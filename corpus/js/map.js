// Corpus map: a WebGL2 point renderer dressed as an atlas plate (light) or a star chart (dark).
//
// Three stacked layers fill the host element:
//   1. underlay  (2D canvas)  paper, adaptive graticule, density contours
//   2. points    (WebGL2)     every passage as one gl.POINTS draw call
//   3. overlay   (2D canvas)  place-name labels, hover ring, selection reticle, neatline frame
// Contours sit under the points and labels above them, as on a printed map.
//
// World coordinates are the layout's xy (roughly [-1, 1]); screen y grows downwards, and so does world y.
// The view is { cx, cy, scale }: the world point at the centre of the canvas and CSS px per world unit.
// Nothing is redrawn unless something changed (dirty flags + one requestAnimationFrame at a time).

const SERIF = '"EB Garamond", Garamond, "Iowan Old Style", Georgia, serif';
const DEG_PER_UNIT = 60;           // graticule figures: one world unit reads as 60°
const MAX_DPR = 2;                 // cap fill rate on 3× phones; points stay crisp at 2×
const ATTR = { from: 0, to: 1, color: 2, size: 3, emph: 4, show: 5 };

// Graticule steps in degrees with their subdivision count (1-2-5 in spirit, minutes and seconds like an atlas).
const STEPS = [
  [90, 3], [45, 3], [30, 3], [20, 4], [10, 5], [5, 5], [2, 4], [1, 4],
  [30 / 60, 3], [20 / 60, 4], [15 / 60, 3], [10 / 60, 5], [5 / 60, 5], [2 / 60, 4], [1 / 60, 4],
  [30 / 3600, 3], [20 / 3600, 4], [10 / 3600, 5], [5 / 3600, 5], [2 / 3600, 4], [1 / 3600, 5],
];

const DEFAULT_THEME = {
  paper: '#E8ECEA', ink: '#1B2A3A', faint: '#CBD3D1', grid: '#C3CCCA',
  gilt: '#9A6B12', label: '#1B2A3A', labelHalo: '#E8ECEA',
};

const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const smoothstep = (a, b, v) => { const t = clamp((v - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
const easeInOutCubic = (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
const linear = (t) => t;
const now = () => performance.now();

// ---------------------------------------------------------------------------------------------
// Shaders

const VERT = `#version 300 es
precision highp float;
layout(location=0) in vec2 aFrom;
layout(location=1) in vec2 aTo;
layout(location=2) in vec4 aColor;
layout(location=3) in float aSize;
layout(location=4) in float aEmph;
layout(location=5) in float aShow;
uniform float uT;
uniform vec4 uView;        // cx, cy, clip units per world unit (x), (y)
uniform float uBase;       // base point diameter in device px
uniform float uDpr;
uniform float uMaxSize;
uniform int uPass;         // 0 = everything not emphasised, 1 = emphasised subset
uniform bool uEmphOn;
uniform vec3 uGilt;
uniform vec3 uFaint;
uniform float uAlpha;
uniform float uFaintAlpha;
out vec4 vColor;
out float vSize;
out float vRing;
void main() {
  vec2 p = mix(aFrom, aTo, uT);
  bool emph = uEmphOn && aEmph > 0.0;
  bool hidden = aShow < 0.5 || (uPass == 0 && emph) || isnan(p.x) || isnan(p.y);
  if (hidden) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); gl_PointSize = 0.0; vColor = vec4(0.0); vSize = 0.0; vRing = 0.0; return; }
  float s = uBase * aSize;
  vec4 col = vec4(aColor.rgb, uAlpha);
  vRing = 0.0;
  if (uEmphOn) {
    if (emph) {
      float e = clamp(aEmph, 0.0, 1.0);
      s *= 1.15 + 0.85 * e;
      col = vec4(mix(aColor.rgb, uGilt, 0.6 + 0.4 * e), 0.75 + 0.25 * e);
      if (e > 0.6) { vRing = 1.0; s += 4.6 * uDpr; }
    } else {
      col = vec4(mix(aColor.rgb, uFaint, 0.62), uFaintAlpha);
      s *= 0.85;
    }
  }
  s = clamp(max(s, uDpr) + 1.0, 1.0, uMaxSize);   // +1 device px of room for the antialiased edge
  gl_Position = vec4((p.x - uView.x) * uView.z, -(p.y - uView.y) * uView.w, 0.0, 1.0);
  gl_PointSize = s;
  vSize = s;
  vColor = col;
}`;

const FRAG = `#version 300 es
precision highp float;
in vec4 vColor;
in float vSize;
in float vRing;
uniform vec3 uInk;
uniform vec3 uPaper;
uniform float uDpr;
out vec4 outColor;
void main() {
  vec2 q = gl_PointCoord * 2.0 - 1.0;
  float r = length(q) * vSize * 0.5;     // distance from centre in device px
  float R = vSize * 0.5 - 0.5;
  vec3 c;
  float a;
  if (vRing > 0.5) {
    // Star-chart hit: gilt disc, a hairline of paper, then a fine ink ring.
    float ringIn = R - 1.2 * uDpr;
    float fillR = ringIn - 1.1 * uDpr;
    float cFill = 1.0 - smoothstep(fillR - 0.5, fillR + 0.5, r);
    float cRing = smoothstep(ringIn - 0.5, ringIn + 0.5, r);
    c = mix(uPaper, vColor.rgb, cFill);
    c = mix(c, uInk, cRing);
    a = 1.0 - smoothstep(R - 0.5, R + 0.5, r);
  } else {
    c = vColor.rgb;
    a = (1.0 - smoothstep(R - 0.5, R + 0.5, r)) * vColor.a;
  }
  if (a <= 0.003) discard;
  outColor = vec4(c * a, a);              // premultiplied: no additive glow, just ink on paper
}`;

// ---------------------------------------------------------------------------------------------

export class CorpusMap {
  constructor(canvasHost, { onHover, onClick, onView } = {}) {
    if (!canvasHost) throw new Error('The map needs an element to draw into.');
    this.host = canvasHost;
    this.onHover = onHover || null;
    this.onClick = onClick || null;
    this.onView = onView || null;

    // Data
    this.n = 0;
    this.from = null;
    this.to = null;
    this.posAnim = null;
    this.posT = 1;
    this.colors = null;
    this.sizes = null;
    this.emph = null;
    this.emphIndex = null;
    this.filter = null;
    this.selected = -1;
    this.hovered = -1;
    this.labels = [];
    this.bounds = { x0: -1, y0: -1, x1: 1, y1: 1 };
    this.index = null;
    this.contours = null;
    this.contourAlpha = 0;
    this.contourTarget = 0;
    this.contourTimer = 0;

    // View
    this.view = { cx: 0, cy: 0, scale: 1 };
    this.baseFit = 1;
    this.insets = { top: 0, right: 0, bottom: 0, left: 0 };
    this.userMoved = false;
    this.camAnim = null;
    this.inertia = null;
    this.W = 0; this.H = 0; this.dpr = 1;

    // Rendering state
    this.dirty = { gl: true, under: true, over: true };
    this.upload = { from: true, to: true, color: true, size: true, emph: true, show: true, index: true };
    this.raf = 0;
    this.lastFrame = 0;
    this.viewChanged = false;
    this.fontEpoch = 0;
    this.glLost = false;

    // Interaction state
    this.pointers = new Map();
    this.drag = null;
    this.pinch = null;
    this.lastTap = null;
    this.mouse = null;          // last mouse position (client px) while over the map
    this.lastPointerType = 'mouse';
    this.gesture = null;

    this.reducedMotion = false;
    this._setupDom();
    this._setupGL();
    this.setTheme(DEFAULT_THEME);
    this._bind();
    this.resize();
    this._loadFonts();
  }

  // ===========================================================================================
  // Public API

  setPositions(xy, { animate = false, duration = 900 } = {}) {
    const n = xy ? xy.length >> 1 : 0;
    const next = new Float32Array(n * 2);
    if (n) next.set(xy.subarray ? xy.subarray(0, n * 2) : xy.slice(0, n * 2));
    const first = !this.to;
    const oldN = this.n;
    const tween = animate && !first && !this.reducedMotion && duration > 0 && oldN > 0;

    if (tween) {
      // Start from wherever points are drawn right now, so successive short tweens (UMAP frames) join up.
      const from = new Float32Array(n * 2);
      const t = this.posT;
      const f0 = this.from, t0 = this.to;
      const m = Math.min(oldN, n);
      for (let i = 0; i < m * 2; i++) {
        const a = f0[i], b = t0[i];
        const v = a + (b - a) * t;
        from[i] = Number.isFinite(v) ? v : next[i];
      }
      for (let i = m * 2; i < n * 2; i++) from[i] = next[i];
      this.from = from;
      this.to = next;
      this.posT = 0;
      // Short segments use linear easing: easing each 140 ms frame in and out would make points stutter.
      this.posAnim = { start: now(), duration, ease: duration < 320 ? linear : easeInOutCubic };
      this.contourTarget = 0;
    } else {
      this.from = next;
      this.to = next;
      this.posT = 1;
      this.posAnim = null;
    }

    if (n !== oldN) this.upload.color = this.upload.size = this.upload.emph = this.upload.show = this.upload.index = true;
    this.n = n;
    this.upload.from = this.upload.to = true;
    this._computeBounds();
    this._buildIndex();
    this._updateFit();

    if (first) {
      this._setViewFit(false);
    } else if (!this.userMoved) {
      // Until the reader takes the controls, the plate keeps the whole corpus framed.
      if (tween) this._animateCamera(this._fitTarget(this.bounds, 0.06), duration, 'lerp', duration < 320 ? linear : easeInOutCubic);
      else this._setViewFit(false);
    }

    // Debounced: rapid un-animated updates (e.g. streamed layout frames) must not rebuild contours every frame.
    this._scheduleContours(first ? 0 : tween ? duration + 260 : 260, first, !tween);
    this._markAll();
  }

  setColors(rgba) {
    this.colors = rgba || null;
    this.upload.color = true;
    this.dirty.gl = true;
    this._request();
  }

  setSizes(sizes) {
    this.sizes = sizes || null;
    this.upload.size = true;
    this.dirty.gl = this.dirty.over = true;
    this._request();
  }

  setEmphasis(strength) {
    this.emph = strength || null;
    this.emphIndex = null;
    if (this.emph) {
      const e = this.emph;
      const list = [];
      for (let i = 0; i < e.length; i++) if (e[i] > 0) list.push(i);
      // Weakest first so the strongest hits are drawn last, on top.
      list.sort((a, b) => e[a] - e[b]);
      this.emphIndex = Uint32Array.from(list);
    }
    this.upload.emph = this.upload.index = true;
    this.dirty.gl = this.dirty.over = true;
    this._request();
  }

  setFilter(mask) {
    this.filter = mask || null;
    this.upload.show = true;
    this.dirty.gl = this.dirty.over = true;
    if (this.hovered >= 0 && this.filter && !this.filter[this.hovered]) this._setHover(-1);
    this._request();
  }

  setSelected(index) {
    const i = Number.isInteger(index) && index >= 0 && index < this.n ? index : -1;
    if (i === this.selected) return;
    this.selected = i;
    this.dirty.over = true;
    this._request();
  }

  setLabels(clusters) {
    const list = Array.isArray(clusters) ? clusters : [];
    let maxR = 0, maxP = 0;
    for (const c of list) {
      if (!c || !c.label || !Number.isFinite(c.x) || !Number.isFinite(c.y)) continue;
      if (c.level === 0) maxR = Math.max(maxR, c.size || 0); else maxP = Math.max(maxP, c.size || 0);
    }
    const prev = new Map(this.labels.map((L) => [L.key, L.alpha]));
    this.labels = [];
    for (const c of list) {
      if (!c || !c.label || !Number.isFinite(c.x) || !Number.isFinite(c.y)) continue;
      const level = c.level === 0 ? 0 : 1;
      const norm = (c.size || 0) / ((level === 0 ? maxR : maxP) || 1);
      const key = `${level}|${c.label}|${c.x.toFixed(4)}|${c.y.toFixed(4)}`;
      this.labels.push({
        key, level, text: String(c.label), x: c.x, y: c.y, size: c.size || 0, norm: clamp(norm, 0, 1),
        alpha: prev.get(key) || 0, target: 0, mkey: '', lines: null, widths: null, charW: null,
        fontSize: 0, font: '', spacing: 0, w: 0, h: 0, sx: 0, sy: 0,
      });
    }
    // Priority for collision avoidance: regions before places, larger before smaller.
    this.labels.sort((a, b) => a.level - b.level || b.size - a.size);
    this.dirty.over = true;
    this._request();
  }

  setTheme(theme) {
    const t = { ...DEFAULT_THEME, ...(this.themeCss || {}), ...(theme || {}) };
    this.themeCss = t;
    const rgb = {};
    for (const k of Object.keys(DEFAULT_THEME)) rgb[k] = this._parseColor(t[k]);
    this.rgb = rgb;
    const p = rgb.paper;
    this.dark = 0.2126 * p[0] + 0.7152 * p[1] + 0.0722 * p[2] < 0.35;
    this.upload.color = true;
    this._markAll();
  }

  // Extra (not in the base contract): screen-space insets covered by app chrome, e.g. the margin panel.
  // Fitting and fly-to centre the content in the uncovered part of the plate.
  setInsets({ top = 0, right = 0, bottom = 0, left = 0 } = {}) {
    this.insets = { top, right, bottom, left };
  }

  flyTo(indices, { padding, duration = 700 } = {}) {
    if (!this.n) return;
    let bb;
    // The whole map fills the plate (as the initial fit does); a set of passages gets more air around it.
    if (padding == null) padding = indices == null ? 0.06 : 0.15;
    if (indices == null) {
      bb = this.bounds;
      this.userMoved = false;
    } else {
      if (!indices.length) return;
      bb = { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity };
      const p = this.to;
      for (const i of indices) {
        if (!(i >= 0 && i < this.n)) continue;
        const x = p[i * 2], y = p[i * 2 + 1];
        if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
        if (x < bb.x0) bb.x0 = x; if (x > bb.x1) bb.x1 = x;
        if (y < bb.y0) bb.y0 = y; if (y > bb.y1) bb.y1 = y;
      }
      if (!Number.isFinite(bb.x0)) return;
      this.userMoved = true;
    }
    this.inertia = null;
    this._animateCamera(this._fitTarget(bb, padding), duration, 'fly', easeInOutCubic);
  }

  zoomBy(factor, aroundClientX, aroundClientY) {
    if (!(factor > 0)) return;
    const rect = this.host.getBoundingClientRect();
    const vp = this._vp();
    const px = aroundClientX != null ? aroundClientX - rect.left : (vp.x0 + vp.x1) / 2;
    const py = aroundClientY != null ? aroundClientY - rect.top : (vp.y0 + vp.y1) / 2;
    this.userMoved = true;
    this.inertia = null;
    const v = this.view;
    const s1 = clamp(v.scale * factor, this._minScale(), this._maxScale());
    const wx = v.cx + (px - this.W / 2) / v.scale;
    const wy = v.cy + (py - this.H / 2) / v.scale;
    const target = { cx: wx - (px - this.W / 2) / s1, cy: wy - (py - this.H / 2) / s1, scale: s1 };
    this._animateCamera(target, 220, 'anchor', easeInOutCubic, { px, py, wx, wy });
  }

  panBy(dxPx, dyPx) {
    this.userMoved = true;
    this.inertia = null;
    const v = this.camAnim ? this.camAnim.to : this.view;
    const target = { cx: v.cx - dxPx / v.scale, cy: v.cy - dyPx / v.scale, scale: v.scale };
    this._animateCamera(target, 180, 'lerp', easeInOutCubic);
  }

  reset() {
    this.flyTo(null, { padding: 0.06, duration: 600 });
  }

  pick(clientX, clientY) {
    if (!this.n || !this.index) return -1;
    const rect = this.host.getBoundingClientRect();
    const px = clientX - rect.left, py = clientY - rect.top;
    const F = this.frame;
    if (px < F.f || py < F.f || px > this.W - F.f || py > this.H - F.f) return -1;
    const v = this.view;
    const wx = v.cx + (px - this.W / 2) / v.scale;
    const wy = v.cy + (py - this.H / 2) / v.scale;
    const baseR = this._pointCss() / 2;
    const r = (10 + baseR * 1.5) / v.scale;
    const g = this.index;
    const gx0 = clamp(Math.floor((wx - r - g.x0) * g.kx), 0, g.gx - 1);
    const gx1 = clamp(Math.floor((wx + r - g.x0) * g.kx), 0, g.gx - 1);
    const gy0 = clamp(Math.floor((wy - r - g.y0) * g.ky), 0, g.gy - 1);
    const gy1 = clamp(Math.floor((wy + r - g.y0) * g.ky), 0, g.gy - 1);
    const emphOn = !!this.emph;
    const e = this.emph, mask = this.filter, sizes = this.sizes;
    const from = this.from, to = this.to, t = this.posT;
    let best = -1, bestD = Infinity;
    const consider = (i) => {
      if (mask && !mask[i]) return;
      const x = from[i * 2] + (to[i * 2] - from[i * 2]) * t;
      const y = from[i * 2 + 1] + (to[i * 2 + 1] - from[i * 2 + 1]) * t;
      const dx = (x - wx) * v.scale, dy = (y - wy) * v.scale;
      let d = Math.sqrt(dx * dx + dy * dy);
      const rad = baseR * (sizes && sizes[i] > 0 ? sizes[i] : 1);
      if (d > 10 + rad) return;
      d -= rad;
      // While a search is lit, prefer the hits over the faint points around them.
      if (emphOn && !(e[i] > 0)) d = d * 2 + 4;
      if (d < bestD) { bestD = d; best = i; }
    };
    if (t < 1) {
      // Mid-tween the dots drawn on screen are not where the grid (built from the targets) has them.
      for (let i = 0; i < this.n; i++) consider(i);
      return best;
    }
    for (let cy = gy0; cy <= gy1; cy++) {
      for (let cx = gx0; cx <= gx1; cx++) {
        const c = cy * g.gx + cx;
        for (let k = g.start[c], end = g.start[c + 1]; k < end; k++) consider(g.items[k]);
      }
    }
    return best;
  }

  screenOf(index) {
    if (!(index >= 0 && index < this.n)) return null;
    const p = this._posOf(index);
    if (!p) return null;
    const rect = this.host.getBoundingClientRect();
    return { x: rect.left + this._sx(p[0]), y: rect.top + this._sy(p[1]) };
  }

  getView() {
    return { cx: this.view.cx, cy: this.view.cy, scale: this.view.scale };
  }

  resize() {
    const rect = this.host.getBoundingClientRect();
    const W = Math.max(0, Math.round(rect.width));
    const H = Math.max(0, Math.round(rect.height));
    // Hidden (List view): keep the view and fit as they were, so coming back restores the same map.
    if ((W === 0 || H === 0) && this.W > 0 && this.H > 0) return;
    const dpr = clamp(window.devicePixelRatio || 1, 1, MAX_DPR);
    const changed = W !== this.W || H !== this.H || dpr !== this.dpr;
    this.W = W; this.H = H; this.dpr = dpr;
    this.frame = this._frameMetrics();
    for (const c of [this.under, this.points, this.over]) {
      const w = Math.max(1, Math.round(W * dpr)), h = Math.max(1, Math.round(H * dpr));
      if (c.width !== w) c.width = w;
      if (c.height !== h) c.height = h;
    }
    this.labelScale = W < 640 ? 0.9 : 1;
    this._updateFit();
    if (this.to && changed) {
      if (!this.userMoved) this._setViewFit(false);
      else this._setView(this.view.cx, this.view.cy, this.view.scale);
    }
    this._watchDpr();
    this._markAll();
  }

  destroy() {
    this.destroyed = true;
    cancelAnimationFrame(this.raf);
    clearTimeout(this.contourTimer);
    this.ro?.disconnect();
    this.dprQuery?.removeEventListener('change', this._onDprChange);
    this.motionQuery?.removeEventListener('change', this._onMotionChange);
    document.fonts?.removeEventListener?.('loadingdone', this._onFontsLoaded);
    const h = this.host;
    for (const [type, fn, opts] of this.listeners) h.removeEventListener(type, fn, opts);
    if (this.gl && !this.glLost) this.gl.getExtension('WEBGL_lose_context')?.loseContext();
    this.under.remove(); this.points.remove(); this.over.remove();
    this.gl = null;
  }

  // ===========================================================================================
  // Setup

  _setupDom() {
    const h = this.host;
    if (getComputedStyle(h).position === 'static') h.style.position = 'relative';
    h.style.overflow = 'hidden';
    h.style.touchAction = 'none';
    h.style.userSelect = 'none';
    h.style.webkitUserSelect = 'none';
    h.style.webkitTapHighlightColor = 'transparent';
    if (!h.hasAttribute('tabindex')) h.tabIndex = 0;
    h.style.cursor = 'grab';
    const mk = () => {
      const c = document.createElement('canvas');
      c.setAttribute('aria-hidden', 'true');
      c.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;display:block;pointer-events:none;';
      h.appendChild(c);
      return c;
    };
    this.under = mk();
    this.points = mk();
    this.over = mk();
    this.uctx = this.under.getContext('2d');
    this.octx = this.over.getContext('2d');
    this.capsNative = 'fontVariantCaps' in this.octx && 'letterSpacing' in this.octx;
  }

  _setupGL() {
    let gl = null;
    try {
      gl = this.points.getContext('webgl2', {
        alpha: true, premultipliedAlpha: true, antialias: false, depth: false, stencil: false,
        preserveDrawingBuffer: false, powerPreference: 'default',
      });
    } catch { gl = null; }
    this.gl = gl;
    if (!gl) {
      // No WebGL2: draw the points with a 2D canvas instead (slower, but the plate still works).
      this.pctx = this.points.getContext('2d');
      this.fallback = true;
      return;
    }
    this._onLost = (e) => { e.preventDefault(); this.glLost = true; this.g = null; };
    this._onRestored = () => { this.glLost = false; this._initGL(); this._markAll(); };
    this.points.addEventListener('webglcontextlost', this._onLost);
    this.points.addEventListener('webglcontextrestored', this._onRestored);
    try {
      this._initGL();
    } catch (err) {
      // A driver that can't build the shaders: swap in a fresh canvas and draw in 2D.
      console.warn(err);
      const fresh = this.points.cloneNode(false);
      this.points.replaceWith(fresh);
      this.points = fresh;
      this.gl = null;
      this.pctx = fresh.getContext('2d');
      this.fallback = true;
    }
  }

  _initGL() {
    const gl = this.gl;
    const compile = (type, src) => {
      const s = gl.createShader(type);
      gl.shaderSource(s, src);
      gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS) && !gl.isContextLost()) {
        throw new Error(`The map's graphics code failed to compile: ${gl.getShaderInfoLog(s)}`);
      }
      return s;
    };
    const prog = gl.createProgram();
    gl.attachShader(prog, compile(gl.VERTEX_SHADER, VERT));
    gl.attachShader(prog, compile(gl.FRAGMENT_SHADER, FRAG));
    gl.linkProgram(prog);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS) && !gl.isContextLost()) {
      throw new Error(`The map's graphics code failed to link: ${gl.getProgramInfoLog(prog)}`);
    }
    const u = {};
    for (const name of ['uT', 'uView', 'uBase', 'uDpr', 'uMaxSize', 'uPass', 'uEmphOn', 'uGilt', 'uFaint',
      'uAlpha', 'uFaintAlpha', 'uInk', 'uPaper']) u[name] = gl.getUniformLocation(prog, name);

    const vao = gl.createVertexArray();
    gl.bindVertexArray(vao);
    const buf = {};
    const attach = (name, loc, comps, type, normalized) => {
      buf[name] = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, buf[name]);
      gl.enableVertexAttribArray(loc);
      gl.vertexAttribPointer(loc, comps, type, normalized, 0, 0);
    };
    attach('from', ATTR.from, 2, gl.FLOAT, false);
    attach('to', ATTR.to, 2, gl.FLOAT, false);
    attach('color', ATTR.color, 4, gl.UNSIGNED_BYTE, true);
    attach('size', ATTR.size, 1, gl.FLOAT, false);
    attach('emph', ATTR.emph, 1, gl.FLOAT, false);
    attach('show', ATTR.show, 1, gl.UNSIGNED_BYTE, false);   // 0/1 bytes read as 0.0/1.0
    buf.index = gl.createBuffer();
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, buf.index);
    gl.bindVertexArray(null);
    gl.bindBuffer(gl.ARRAY_BUFFER, null);

    const range = gl.getParameter(gl.ALIASED_POINT_SIZE_RANGE);
    this.g = { prog, u, vao, buf, maxPoint: range ? range[1] : 64, emphCount: 0, has: {} };
    for (const k of Object.keys(this.upload)) this.upload[k] = true;
  }

  _bind() {
    const h = this.host;
    this.listeners = [];
    const on = (type, fn, opts) => { h.addEventListener(type, fn, opts); this.listeners.push([type, fn, opts]); };
    on('pointerdown', (e) => this._onPointerDown(e));
    on('pointermove', (e) => this._onPointerMove(e));
    on('pointerup', (e) => this._onPointerUp(e, false));
    on('pointercancel', (e) => this._onPointerUp(e, true));
    on('pointerleave', (e) => { if (e.pointerType !== 'touch' && !this.pointers.size) { this.mouse = null; this._setHover(-1); } });
    on('wheel', (e) => this._onWheel(e), { passive: false });
    on('dblclick', (e) => this._onDblClick(e));
    on('keydown', (e) => this._onKey(e));
    on('contextmenu', (e) => { if (this.pointers.size > 1) e.preventDefault(); });
    // Safari's trackpad pinch arrives as non-standard gesture events rather than ctrl+wheel.
    on('gesturestart', (e) => { e.preventDefault(); this.gesture = { scale: 1 }; });
    on('gesturechange', (e) => {
      e.preventDefault();
      if (!this.gesture) return;
      const f = e.scale / this.gesture.scale;
      this.gesture.scale = e.scale;
      const rect = h.getBoundingClientRect();
      this._interact();
      this._zoomAt(f, e.clientX - rect.left, e.clientY - rect.top);
    });
    on('gestureend', (e) => { e.preventDefault(); this.gesture = null; });

    this.ro = new ResizeObserver(() => this.resize());
    this.ro.observe(h);

    this.motionQuery = window.matchMedia?.('(prefers-reduced-motion: reduce)') || null;
    this.reducedMotion = !!this.motionQuery?.matches;
    this._onMotionChange = () => { this.reducedMotion = !!this.motionQuery.matches; };
    this.motionQuery?.addEventListener('change', this._onMotionChange);
  }

  _watchDpr() {
    const raw = window.devicePixelRatio || 1;
    if (this.dprWatched === raw) return;
    this.dprQuery?.removeEventListener('change', this._onDprChange);
    this.dprWatched = raw;
    this._onDprChange = () => this.resize();
    this.dprQuery = window.matchMedia?.(`(resolution: ${raw}dppx)`) || null;
    this.dprQuery?.addEventListener('change', this._onDprChange);
  }

  _loadFonts() {
    if (!document.fonts) return;
    this._onFontsLoaded = () => { this.fontEpoch++; this.dirty.over = true; this._request(); };
    document.fonts.addEventListener?.('loadingdone', this._onFontsLoaded);
    Promise.all([
      document.fonts.load(`500 16px ${SERIF}`, 'Abc°'),
      document.fonts.load(`italic 400 14px ${SERIF}`, 'Abc'),
      document.fonts.load(`400 11px ${SERIF}`, '0123456789°′″−'),
    ]).then(this._onFontsLoaded, () => {});
  }

  _parseColor(css) {
    // Let the browser resolve any CSS colour (hex, rgb(), oklch()...) by painting one pixel.
    if (!this.colorCtx) {
      const c = document.createElement('canvas');
      c.width = c.height = 1;
      this.colorCtx = c.getContext('2d', { willReadFrequently: true });
    }
    const ctx = this.colorCtx;
    ctx.clearRect(0, 0, 1, 1);
    ctx.fillStyle = '#000';
    ctx.fillStyle = css;
    ctx.fillRect(0, 0, 1, 1);
    // getImageData returns un-premultiplied values, so the channels are usable as they are.
    const d = ctx.getImageData(0, 0, 1, 1).data;
    return [d[0] / 255, d[1] / 255, d[2] / 255, d[3] / 255];
  }

  // ===========================================================================================
  // Geometry helpers

  _frameMetrics() {
    // Neatline: outer rule at o, figures in the band o..s, a chequered scale strip s..f, inner rule at f.
    return this.W < 640
      ? { o: 5, s: 16, f: 20, font: 9.5, minGrid: 78 }
      : { o: 8, s: 22, f: 26, font: 10.5, minGrid: 110 };
  }

  _vp() {
    const F = this.frame || this._frameMetrics(), i = this.insets;
    const x0 = F.f + i.left, y0 = F.f + i.top;
    const x1 = Math.max(x0 + 1, this.W - F.f - i.right);
    const y1 = Math.max(y0 + 1, this.H - F.f - i.bottom);
    return { x0, y0, x1, y1 };
  }

  _sx(wx) { return (wx - this.view.cx) * this.view.scale + this.W / 2; }
  _sy(wy) { return (wy - this.view.cy) * this.view.scale + this.H / 2; }

  _posOf(i) {
    const f = this.from, t = this.to, k = this.posT;
    const x = f[i * 2] + (t[i * 2] - f[i * 2]) * k;
    const y = f[i * 2 + 1] + (t[i * 2 + 1] - f[i * 2 + 1]) * k;
    return Number.isFinite(x) && Number.isFinite(y) ? [x, y] : null;
  }

  _computeBounds() {
    const p = this.to, n = this.n;
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (let i = 0; i < n; i++) {
      const x = p[i * 2], y = p[i * 2 + 1];
      if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
      if (x < x0) x0 = x; if (x > x1) x1 = x;
      if (y < y0) y0 = y; if (y > y1) y1 = y;
    }
    if (!Number.isFinite(x0)) { x0 = -1; y0 = -1; x1 = 1; y1 = 1; }
    if (x1 - x0 < 1e-6) { x0 -= 0.5; x1 += 0.5; }
    if (y1 - y0 < 1e-6) { y0 -= 0.5; y1 += 0.5; }
    this.bounds = { x0, y0, x1, y1 };
  }

  _updateFit() {
    // Zoom-dependent styling (labels, point size) is relative to "the whole corpus fits the plate".
    const F = this.frame || this._frameMetrics();
    const b = this.bounds;
    const vw = Math.max(1, this.W - 2 * F.f), vh = Math.max(1, this.H - 2 * F.f);
    this.baseFit = Math.max(1e-6, Math.min(vw / (b.x1 - b.x0), vh / (b.y1 - b.y0)) * 0.88);
  }

  _minScale() { return this.baseFit * 0.5; }
  _maxScale() { return this.baseFit * 256; }
  _zoomRel() { return this.view.scale / this.baseFit; }

  _pointCss() {
    // Base dot diameter in CSS px: bigger for small corpora, smaller for dense ones, growing gently with zoom.
    const n = Math.max(1, this.n);
    const base = clamp(14 / Math.pow(n, 0.2), 2.2, 6);
    return base * clamp(Math.pow(this._zoomRel(), 0.4), 0.75, 4);
  }

  _fitTarget(bb, padding) {
    const vp = this._vp();
    const pad = clamp(padding, 0, 0.45);
    const vw = (vp.x1 - vp.x0) * (1 - 2 * pad), vh = (vp.y1 - vp.y0) * (1 - 2 * pad);
    const bw = Math.max(bb.x1 - bb.x0, 1e-9), bh = Math.max(bb.y1 - bb.y0, 1e-9);
    let scale = Math.min(vw / bw, vh / bh);
    const cap = this.baseFit * 8;
    if (scale > cap) scale = Math.max(cap, Math.min(this.view.scale, this._maxScale()));
    scale = clamp(scale, this._minScale(), this._maxScale());
    const ux = (bb.x0 + bb.x1) / 2, uy = (bb.y0 + bb.y1) / 2;
    const offX = (vp.x0 + vp.x1) / 2 - this.W / 2, offY = (vp.y0 + vp.y1) / 2 - this.H / 2;
    return { cx: ux - offX / scale, cy: uy - offY / scale, scale };
  }

  _setViewFit() {
    const t = this._fitTarget(this.bounds, 0.06);
    this.camAnim = null;
    this._setView(t.cx, t.cy, t.scale);
  }

  _setView(cx, cy, scale) {
    const s = clamp(scale, this._minScale(), this._maxScale());
    const b = this.bounds;
    const mx = (b.x1 - b.x0) * 0.6, my = (b.y1 - b.y0) * 0.6;
    const ncx = clamp(cx, b.x0 - mx, b.x1 + mx);
    const ncy = clamp(cy, b.y0 - my, b.y1 + my);
    const v = this.view;
    if (ncx === v.cx && ncy === v.cy && s === v.scale) return;
    v.cx = ncx; v.cy = ncy; v.scale = s;
    this.viewChanged = true;
    this._markAll();
  }

  _zoomAt(factor, px, py) {
    const v = this.view;
    const s1 = clamp(v.scale * factor, this._minScale(), this._maxScale());
    const wx = v.cx + (px - this.W / 2) / v.scale;
    const wy = v.cy + (py - this.H / 2) / v.scale;
    this._setView(wx - (px - this.W / 2) / s1, wy - (py - this.H / 2) / s1, s1);
  }

  _interact() {
    // The reader has taken the controls: stop programmatic motion and stop auto-framing.
    this.userMoved = true;
    this.camAnim = null;
    this.inertia = null;
  }

  _animateCamera(to, duration, kind, ease, anchor) {
    const v = this.view;
    if (this.reducedMotion || duration <= 0 || !this.W) {
      this.camAnim = null;
      this._setView(to.cx, to.cy, to.scale);
      return;
    }
    const a = { start: now(), duration, ease, kind, to, from: { ...v }, anchor };
    if (kind === 'fly') {
      // van Wijk & Nuij smooth zoom: zoom out, travel, zoom in, along the path that feels shortest.
      const vp = this._vp();
      const offX = (vp.x0 + vp.x1) / 2 - this.W / 2, offY = (vp.y0 + vp.y1) / 2 - this.H / 2;
      const size = Math.min(vp.x1 - vp.x0, vp.y1 - vp.y0);
      const p0 = [v.cx + offX / v.scale, v.cy + offY / v.scale, size / v.scale];
      const p1 = [to.cx + offX / to.scale, to.cy + offY / to.scale, size / to.scale];
      const z = interpolateZoom(p0, p1);
      a.zoom = z; a.offX = offX; a.offY = offY; a.size = size;
      a.duration = clamp(z.S * 420, duration * 0.6, duration * 2);
    }
    this.camAnim = a;
    this._request();
  }

  _stepCamera(t) {
    const a = this.camAnim;
    const k = a.ease(clamp((t - a.start) / a.duration, 0, 1));
    const f = a.from, to = a.to;
    if (a.kind === 'fly') {
      const [ux, uy, w] = a.zoom.at(k);
      const s = a.size / w;
      this._setView(ux - a.offX / s, uy - a.offY / s, s);
    } else if (a.kind === 'anchor') {
      const s = Math.exp(Math.log(f.scale) + (Math.log(to.scale) - Math.log(f.scale)) * k);
      const { px, py, wx, wy } = a.anchor;
      this._setView(wx - (px - this.W / 2) / s, wy - (py - this.H / 2) / s, s);
    } else {
      const s = Math.exp(Math.log(f.scale) + (Math.log(to.scale) - Math.log(f.scale)) * k);
      this._setView(f.cx + (to.cx - f.cx) * k, f.cy + (to.cy - f.cy) * k, s);
    }
    if (k >= 1 || t - a.start >= a.duration) { this.camAnim = null; this._setView(to.cx, to.cy, to.scale); return false; }
    return true;
  }

  // ===========================================================================================
  // Spatial index for picking: a uniform grid in CSR form (cell starts + item list), ~3 points per cell.

  _buildIndex() {
    const n = this.n, p = this.to, b = this.bounds;
    const w = b.x1 - b.x0, h = b.y1 - b.y0;
    const cells = Math.max(1, n / 3);
    const gx = clamp(Math.round(Math.sqrt(cells * w / h)), 1, 2048);
    const gy = clamp(Math.round(cells / gx), 1, 2048);
    const kx = gx / w, ky = gy / h;
    const cellOf = new Int32Array(n);
    const start = new Int32Array(gx * gy + 1);
    for (let i = 0; i < n; i++) {
      const x = p[i * 2], y = p[i * 2 + 1];
      if (!Number.isFinite(x) || !Number.isFinite(y)) { cellOf[i] = -1; continue; }
      const c = clamp(Math.floor((y - b.y0) * ky), 0, gy - 1) * gx + clamp(Math.floor((x - b.x0) * kx), 0, gx - 1);
      cellOf[i] = c;
      start[c + 1]++;
    }
    for (let c = 0; c < gx * gy; c++) start[c + 1] += start[c];
    const fill = start.slice(0, gx * gy);
    const items = new Int32Array(start[gx * gy]);
    for (let i = 0; i < n; i++) { const c = cellOf[i]; if (c >= 0) items[fill[c]++] = i; }
    this.index = { gx, gy, kx, ky, x0: b.x0, y0: b.y0, start, items };
  }

  // ===========================================================================================
  // Density contours: KDE on a square grid, then marching squares, chained and smoothed into Path2Ds.

  _scheduleContours(delay, instant, keep) {
    clearTimeout(this.contourTimer);
    if (!this.n) { this.contours = null; return; }
    this.contourTimer = setTimeout(() => {
      if (this.destroyed) return;
      if (this.posAnim) { this._scheduleContours(150, false, false); return; }
      const hadVisible = this.contours && this.contourAlpha > 0.5;
      this.contours = this._computeContours();
      // A quiet swap when nothing animated (e.g. a few files placed); a fade-in after points settle.
      this.contourAlpha = instant || this.reducedMotion || (keep && hadVisible) ? 1 : 0;
      this.contourTarget = 1;
      this.dirty.under = true;
      this._request();
    }, delay);
  }

  _computeContours() {
    const n = this.n, p = this.to, b = this.bounds;
    if (n < 12) return null;
    const G = n > 3000 ? 128 : 96;
    const ext = Math.max(b.x1 - b.x0, b.y1 - b.y0) * 1.3;
    const cell = ext / (G - 1);
    const ox = (b.x0 + b.x1) / 2 - ext / 2, oy = (b.y0 + b.y1) / 2 - ext / 2;
    const grid = new Float32Array(G * G);

    // Bilinear splat.
    for (let i = 0; i < n; i++) {
      const x = p[i * 2], y = p[i * 2 + 1];
      if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
      const fx = (x - ox) / cell, fy = (y - oy) / cell;
      const ix = Math.floor(fx), iy = Math.floor(fy);
      if (ix < 0 || iy < 0 || ix >= G - 1 || iy >= G - 1) continue;
      const tx = fx - ix, ty = fy - iy, k = iy * G + ix;
      grid[k] += (1 - tx) * (1 - ty);
      grid[k + 1] += tx * (1 - ty);
      grid[k + G] += (1 - tx) * ty;
      grid[k + G + 1] += tx * ty;
    }

    // Separable Gaussian blur; sparser corpora get a wider kernel so outlines don't break into specks.
    // Very small corpora (a single document) would otherwise draw a ring around every point.
    const sigma = clamp(3.2 - 0.38 * Math.log10(n), 1.4, 2.6) + (n < 200 ? 4 * (1 - n / 200) : 0);
    const rad = Math.ceil(sigma * 3);
    const kernel = new Float32Array(rad * 2 + 1);
    let ks = 0;
    for (let i = -rad; i <= rad; i++) { kernel[i + rad] = Math.exp(-(i * i) / (2 * sigma * sigma)); ks += kernel[i + rad]; }
    for (let i = 0; i < kernel.length; i++) kernel[i] /= ks;
    const tmp = new Float32Array(G * G);
    for (let y = 0; y < G; y++) {
      const row = y * G;
      for (let x = 0; x < G; x++) {
        let s = 0;
        for (let k = -rad; k <= rad; k++) { const xx = x + k; if (xx >= 0 && xx < G) s += grid[row + xx] * kernel[k + rad]; }
        tmp[row + x] = s;
      }
    }
    for (let x = 0; x < G; x++) {
      for (let y = 0; y < G; y++) {
        let s = 0;
        for (let k = -rad; k <= rad; k++) { const yy = y + k; if (yy >= 0 && yy < G) s += tmp[yy * G + x] * kernel[k + rad]; }
        grid[y * G + x] = s;
      }
    }

    // Levels relative to a high percentile rather than the single densest cell, which is often a spike.
    const vals = [];
    for (let i = 0; i < grid.length; i++) if (grid[i] > 1e-6) vals.push(grid[i]);
    if (vals.length < 8) return null;
    vals.sort((a, c) => a - c);
    const top = vals[Math.min(vals.length - 1, Math.floor(vals.length * 0.995))];
    const fractions = n < 80 ? [0.12, 0.35, 0.65] : [0.06, 0.14, 0.27, 0.45, 0.68];

    const paths = [];
    fractions.forEach((f, li) => {
      const path = marchingSquares(grid, G, f * top, ox, oy, cell);
      if (path) paths.push({ path, level: li, count: fractions.length });
    });
    return paths.length ? paths : null;
  }

  // ===========================================================================================
  // Frame loop

  _markAll() {
    this.dirty.gl = this.dirty.under = this.dirty.over = true;
    this._request();
  }

  _request() {
    if (this.raf || this.destroyed) return;
    this.raf = requestAnimationFrame((t) => this._frame(t));
  }

  _frame(t) {
    this.raf = 0;
    if (this.destroyed) return;
    const dt = this.lastFrame ? Math.min(64, t - this.lastFrame) : 16;
    this.lastFrame = t;
    let more = false;
    const tNow = now();

    if (this.camAnim) more = this._stepCamera(tNow) || more;

    if (this.inertia) {
      const it = this.inertia;
      const decay = Math.exp(-dt / 325);
      it.vx *= decay; it.vy *= decay;
      const v = this.view;
      this._setView(v.cx - (it.vx * dt) / v.scale, v.cy - (it.vy * dt) / v.scale, v.scale);
      if (Math.hypot(it.vx, it.vy) < 0.02) this.inertia = null; else more = true;
    }

    if (this.posAnim) {
      const a = this.posAnim;
      const k = clamp((tNow - a.start) / a.duration, 0, 1);
      this.posT = a.ease(k);
      this.dirty.gl = this.dirty.over = true;
      if (k >= 1) { this.posAnim = null; this.posT = 1; } else more = true;
    }

    if (this.contourAlpha !== this.contourTarget) {
      const rate = dt / (this.contourTarget > this.contourAlpha ? 600 : 220);
      this.contourAlpha = this.reducedMotion ? this.contourTarget
        : this.contourTarget > this.contourAlpha ? Math.min(this.contourTarget, this.contourAlpha + rate)
          : Math.max(this.contourTarget, this.contourAlpha - rate);
      this.dirty.under = true;
      if (this.contourAlpha !== this.contourTarget) more = true;
    }

    if (this.viewChanged) {
      this.viewChanged = false;
      this.onView?.(this.getView());
      // onView hides the hover card; forget the hovered point so the re-pick below reports it again.
      if (this.hovered >= 0 && this.mouse) { this.hovered = -1; this.hoverPending = true; this.dirty.over = true; }
    }

    // Points move under a resting cursor while zooming or settling, so re-pick.
    if (this.mouse && !this.pointers.size && (this.hoverPending || this.dirty.gl || this.dirty.over)) {
      this.hoverPending = false;
      this._setHover(this.pick(this.mouse.x, this.mouse.y), this.mouse.x, this.mouse.y);
    }

    if (this.W && this.H) {
      if (this.dirty.under) { this.dirty.under = false; this._drawUnder(); }
      if (this.dirty.gl) { this.dirty.gl = false; if (this.fallback) this._drawPoints2D(); else this._drawGL(); }
      if (this.dirty.over || this._labelsAnimating) { this.dirty.over = false; more = this._drawOver(dt) || more; }
    }

    if (more) this._request();
  }

  // ===========================================================================================
  // WebGL points

  _padded(src, n, comps, Type, fill) {
    // Attribute buffers must cover every point; pad short arrays with a default.
    const need = n * comps;
    if (src && src.length >= need && src instanceof Type) return src.subarray(0, need);
    const out = new Type(need);
    if (fill !== 0) out.fill(fill);
    if (src) out.set(src.length > need ? src.subarray(0, need) : src);
    return out;
  }

  _uploadBuffers() {
    const gl = this.gl, g = this.g, n = this.n, up = this.upload;
    gl.bindVertexArray(g.vao);
    const put = (name, data) => { gl.bindBuffer(gl.ARRAY_BUFFER, g.buf[name]); gl.bufferData(gl.ARRAY_BUFFER, data, gl.DYNAMIC_DRAW); };
    if (up.from) { put('from', this.from || new Float32Array(0)); up.from = false; }
    if (up.to) { put('to', this.to || new Float32Array(0)); up.to = false; }
    if (up.color) {
      g.has.color = !!this.colors;
      if (this.colors) {
        const c = this._padded(this.colors, n, 4, Uint8Array, 0);
        if (this.colors.length < n * 4) {
          // Pad missing colours with ink rather than transparent black.
          const ink = this.rgb.ink.map((v) => Math.round(v * 255));
          for (let i = this.colors.length >> 2; i < n; i++) { c[i * 4] = ink[0]; c[i * 4 + 1] = ink[1]; c[i * 4 + 2] = ink[2]; c[i * 4 + 3] = 255; }
        }
        put('color', c);
      }
      up.color = false;
    }
    if (up.size) { g.has.size = !!this.sizes; if (this.sizes) put('size', this._padded(this.sizes, n, 1, Float32Array, 1)); up.size = false; }
    if (up.emph) { g.has.emph = !!this.emph; if (this.emph) put('emph', this._padded(this.emph, n, 1, Float32Array, 0)); up.emph = false; }
    if (up.show) { g.has.show = !!this.filter; if (this.filter) put('show', this._padded(this.filter, n, 1, Uint8Array, 1)); up.show = false; }
    if (up.index) {
      let idx = this.emphIndex || new Uint32Array(0);
      if (idx.length) {
        // Indices are sorted by strength, not value, so check every one is in range.
        let ok = true;
        for (let i = 0; i < idx.length; i++) if (idx[i] >= n) { ok = false; break; }
        if (!ok) idx = idx.filter((i) => i < n);
      }
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, g.buf.index);
      gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, idx, gl.DYNAMIC_DRAW);
      g.emphCount = idx.length;
      up.index = false;
    }
    // Constant attributes when there is no per-point data.
    const toggle = (loc, has) => (has ? gl.enableVertexAttribArray(loc) : gl.disableVertexAttribArray(loc));
    toggle(ATTR.color, g.has.color);
    toggle(ATTR.size, g.has.size);
    toggle(ATTR.emph, g.has.emph);
    toggle(ATTR.show, g.has.show);
    gl.bindBuffer(gl.ARRAY_BUFFER, null);
    gl.bindVertexArray(null);
  }

  _drawGL() {
    const gl = this.gl, g = this.g;
    if (!gl || !g || this.glLost || gl.isContextLost()) return;
    const w = this.points.width, h = this.points.height;
    gl.viewport(0, 0, w, h);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    if (!this.n) return;
    this._uploadBuffers();

    const ink = this.rgb.ink, paper = this.rgb.paper, gilt = this.rgb.gilt, faint = this.rgb.faint;
    gl.useProgram(g.prog);
    gl.bindVertexArray(g.vao);
    if (!g.has.color) gl.vertexAttrib4f(ATTR.color, ink[0], ink[1], ink[2], 1);
    if (!g.has.size) gl.vertexAttrib1f(ATTR.size, 1);
    if (!g.has.emph) gl.vertexAttrib1f(ATTR.emph, 0);
    if (!g.has.show) gl.vertexAttrib1f(ATTR.show, 1);

    const v = this.view, dpr = this.dpr;
    const u = g.u;
    gl.uniform1f(u.uT, this.posT);
    gl.uniform4f(u.uView, v.cx, v.cy, (2 * v.scale) / this.W, (2 * v.scale) / this.H);
    gl.uniform1f(u.uBase, this._pointCss() * dpr);
    gl.uniform1f(u.uDpr, dpr);
    gl.uniform1f(u.uMaxSize, g.maxPoint);
    const emphOn = !!this.emph;
    gl.uniform1i(u.uEmphOn, emphOn ? 1 : 0);
    gl.uniform3f(u.uGilt, gilt[0], gilt[1], gilt[2]);
    gl.uniform3f(u.uFaint, faint[0], faint[1], faint[2]);
    gl.uniform3f(u.uInk, ink[0], ink[1], ink[2]);
    gl.uniform3f(u.uPaper, paper[0], paper[1], paper[2]);
    const n = this.n;
    gl.uniform1f(u.uAlpha, n > 20000 ? 0.74 : n > 5000 ? 0.82 : 0.9);
    gl.uniform1f(u.uFaintAlpha, this.dark ? 0.38 : 0.5);

    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    gl.uniform1i(u.uPass, 0);
    gl.drawArrays(gl.POINTS, 0, n);
    if (emphOn && g.emphCount) {
      gl.uniform1i(u.uPass, 1);
      gl.drawElements(gl.POINTS, g.emphCount, gl.UNSIGNED_INT, 0);
    }
    gl.bindVertexArray(null);
  }

  // 2D fallback for browsers without WebGL2: small square-ish discs written straight into an ImageData.
  _drawPoints2D() {
    const ctx = this.pctx, w = this.points.width, h = this.points.height;
    if (!ctx) return;
    if (!this.img || this.img.width !== w || this.img.height !== h) this.img = ctx.createImageData(w, h);
    const data = this.img.data;
    data.fill(0);
    const n = this.n;
    if (n) {
      const v = this.view, dpr = this.dpr, W2 = this.W / 2, H2 = this.H / 2;
      const base = this._pointCss() * dpr;
      const ink = this.rgb.ink.map((c) => Math.round(c * 255));
      const faint = this.rgb.faint.map((c) => Math.round(c * 255));
      const gilt = this.rgb.gilt.map((c) => Math.round(c * 255));
      const cols = this.colors, mask = this.filter, e = this.emph, sizes = this.sizes;
      const disc = (cx, cy, r, R, G, B) => {
        const ri = Math.max(0, Math.round(r)), r2 = (r + 0.35) * (r + 0.35);
        for (let dy = -ri; dy <= ri; dy++) {
          const y = cy + dy;
          if (y < 0 || y >= h) continue;
          for (let dx = -ri; dx <= ri; dx++) {
            if (dx * dx + dy * dy > r2) continue;
            const x = cx + dx;
            if (x < 0 || x >= w) continue;
            const o = (y * w + x) * 4;
            data[o] = R; data[o + 1] = G; data[o + 2] = B; data[o + 3] = 255;
          }
        }
      };
      const draw = (i, strong) => {
        const p = this._posOf(i);
        if (!p) return;
        const x = Math.round(((p[0] - v.cx) * v.scale + W2) * dpr), y = Math.round(((p[1] - v.cy) * v.scale + H2) * dpr);
        let r = (base * (sizes && sizes[i] > 0 ? sizes[i] : 1)) / 2;
        let R = cols ? cols[i * 4] : ink[0], G = cols ? cols[i * 4 + 1] : ink[1], B = cols ? cols[i * 4 + 2] : ink[2];
        if (cols && i * 4 + 2 >= cols.length) { R = ink[0]; G = ink[1]; B = ink[2]; }
        if (e) {
          if (strong) { r *= 1.15 + 0.85 * e[i]; R = gilt[0]; G = gilt[1]; B = gilt[2]; }
          else { R = (R + faint[0] * 2) / 3; G = (G + faint[1] * 2) / 3; B = (B + faint[2] * 2) / 3; r *= 0.85; }
        }
        disc(x, y, r, R, G, B);
      };
      for (let i = 0; i < n; i++) {
        if (mask && !mask[i]) continue;
        if (e && e[i] > 0) continue;
        draw(i, false);
      }
      if (e && this.emphIndex) for (const i of this.emphIndex) if (i < n && (!mask || mask[i])) draw(i, true);
    }
    ctx.putImageData(this.img, 0, 0);
  }

  // ===========================================================================================
  // Underlay: paper, graticule, contours

  _graticule(axis) {
    // Choose the finest step whose spacing on screen is still comfortable, and the visible range in degrees.
    const v = this.view, F = this.frame;
    const pxPerDeg = v.scale / DEG_PER_UNIT;
    let step = STEPS[0][0], sub = STEPS[0][1];
    for (const [s, d] of STEPS) {
      if (s * pxPerDeg >= F.minGrid) { step = s; sub = d; } else break;
    }
    let d0, d1;
    if (axis === 'x') {
      d0 = (v.cx - this.W / 2 / v.scale) * DEG_PER_UNIT;
      d1 = (v.cx + this.W / 2 / v.scale) * DEG_PER_UNIT;
    } else {
      // Latitude reads upwards: the top of the plate is north.
      d0 = -(v.cy + this.H / 2 / v.scale) * DEG_PER_UNIT;
      d1 = -(v.cy - this.H / 2 / v.scale) * DEG_PER_UNIT;
    }
    return { step, sub, d0, d1, pxPerDeg };
  }

  _degToScreen(axis, deg) {
    return axis === 'x' ? this._sx(deg / DEG_PER_UNIT) : this._sy(-deg / DEG_PER_UNIT);
  }

  _drawUnder() {
    const ctx = this.uctx, dpr = this.dpr, W = this.W, H = this.H, F = this.frame;
    const th = this.themeCss;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.globalAlpha = 1;
    ctx.fillStyle = th.paper;
    ctx.fillRect(0, 0, W, H);

    ctx.save();
    ctx.beginPath();
    ctx.rect(F.f, F.f, W - 2 * F.f, H - 2 * F.f);
    ctx.clip();

    // Adaptive graticule: major hairlines, with the next finer level fading in as there is room for it.
    const hair = 1 / dpr;
    const snap = (x) => (Math.round(x * dpr) + 0.5) / dpr;
    ctx.lineWidth = hair;
    ctx.strokeStyle = th.grid;
    for (const axis of ['x', 'y']) {
      const g = this._graticule(axis);
      const subStep = g.step / g.sub;
      const subA = clamp((subStep * g.pxPerDeg - 16) / 40, 0, 1) * 0.45;
      const drawLines = (step, alpha, skipMajor) => {
        if (alpha <= 0.01) return;
        ctx.globalAlpha = alpha;
        ctx.beginPath();
        const k0 = Math.ceil(g.d0 / step - 1e-6), k1 = Math.floor(g.d1 / step + 1e-6);
        if (k1 - k0 > 2000) return;
        for (let k = k0; k <= k1; k++) {
          if (skipMajor && Math.abs(k * step / g.step - Math.round(k * step / g.step)) < 1e-6) continue;
          const s = snap(this._degToScreen(axis, k * step));
          if (axis === 'x') { ctx.moveTo(s, F.f); ctx.lineTo(s, H - F.f); } else { ctx.moveTo(F.f, s); ctx.lineTo(W - F.f, s); }
        }
        ctx.stroke();
      };
      drawLines(subStep, subA, true);
      drawLines(g.step, 1, false);
    }
    ctx.globalAlpha = 1;

    // Density contours, like nebula outlines on a star chart: hairlines, the outermost dotted.
    if (this.contours && this.contourAlpha > 0.01) {
      const v = this.view;
      ctx.setTransform(dpr * v.scale, 0, 0, dpr * v.scale, dpr * (W / 2 - v.cx * v.scale), dpr * (H / 2 - v.cy * v.scale));
      ctx.strokeStyle = th.ink;
      ctx.lineJoin = 'round';
      ctx.lineCap = 'round';
      for (const c of this.contours) {
        const depth = c.count > 1 ? c.level / (c.count - 1) : 0;
        ctx.globalAlpha = this.contourAlpha * (this.dark ? 0.16 + 0.16 * depth : 0.13 + 0.15 * depth);
        if (c.level === 0) {
          ctx.lineWidth = 0.9 / v.scale;
          ctx.setLineDash([0.01 / v.scale, 3.2 / v.scale]);
        } else {
          ctx.lineWidth = (0.6 + 0.25 * depth) / v.scale;
          ctx.setLineDash([]);
        }
        ctx.stroke(c.path);
      }
      ctx.setLineDash([]);
      ctx.globalAlpha = 1;
    }
    ctx.restore();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
  }

  // ===========================================================================================
  // Overlay: labels, hover, reticle, neatline

  _applyLabelFont(ctx, L) {
    ctx.font = L.font;
    if (this.capsNative) {
      ctx.fontVariantCaps = L.level === 0 ? 'all-small-caps' : 'normal';
      ctx.letterSpacing = L.level === 0 ? `${L.spacing}px` : '0px';
    }
  }

  _resetFont(ctx) {
    if (this.capsNative) { ctx.fontVariantCaps = 'normal'; ctx.letterSpacing = '0px'; }
  }

  _measureLabel(ctx, L) {
    const key = `${this.fontEpoch}|${this.labelScale}`;
    if (L.mkey === key) return;
    L.mkey = key;
    const region = L.level === 0;
    let size = (region ? 12.5 + 7.5 * Math.sqrt(L.norm) : 12 + 3 * Math.sqrt(L.norm)) * this.labelScale;
    let text = L.text;
    if (region && !this.capsNative) { text = text.toUpperCase(); size *= 0.8; }   // synthetic small caps
    L.fontSize = size;
    L.spacing = region ? 0.18 * size : 0;
    L.font = region ? `500 ${size}px ${SERIF}` : `italic 400 ${size}px ${SERIF}`;
    this._applyLabelFont(ctx, L);
    const measure = (s) => {
      if (region && !this.capsNative) {
        const cw = [...s].map((ch) => ctx.measureText(ch).width);
        return { w: cw.reduce((a, b) => a + b, 0) + L.spacing * Math.max(0, cw.length - 1), cw };
      }
      // Native letterSpacing adds space after the last glyph too; drop it so text centres truly.
      return { w: ctx.measureText(s).width - (region ? L.spacing : 0), cw: null };
    };
    let lines = [text];
    let m = [measure(text)];
    // Long region names break at the ampersand onto two lines, as an atlas would set them.
    if (region && m[0].w > 200 * this.labelScale && text.includes(' & ')) {
      const at = text.indexOf(' & ');
      lines = [text.slice(0, at + 2), text.slice(at + 3)];
      m = lines.map(measure);
    }
    this._resetFont(ctx);
    L.lines = lines;
    L.widths = m.map((x) => x.w);
    L.charW = m.map((x) => x.cw);
    L.w = Math.max(...L.widths);
    L.lineH = size * (region ? 1.25 : 1.15);
    L.h = L.lineH * lines.length;
  }

  _labelTargets(ctx) {
    const z = this._zoomRel();
    const F = this.frame, W = this.W, H = this.H;
    const placed = [];
    const hits = (x0, y0, x1, y1) => {
      for (let i = 0; i < placed.length; i += 4) {
        if (x0 < placed[i + 2] && x1 > placed[i] && y0 < placed[i + 3] && y1 > placed[i + 1]) return true;
      }
      return false;
    };
    // Keep the reticle clear of names.
    if (this.selected >= 0) {
      const p = this._posOf(this.selected);
      if (p) { const x = this._sx(p[0]), y = this._sy(p[1]); placed.push(x - 18, y - 18, x + 18, y + 18); }
    }
    for (const L of this.labels) {
      let a;
      if (L.level === 0) {
        // Regions: present when zoomed out, receding as you go deep (larger regions persist longer).
        const vs = 2.2 + 2.5 * L.norm;
        a = 1 - smoothstep(vs, vs * 2, z);
      } else {
        // Places: appear as you zoom in, larger places first.
        const as = 1.25 + 2.2 * (1 - Math.sqrt(L.norm));
        a = smoothstep(as, as * 1.5, z);
      }
      L.target = 0;
      if (a < 0.02) continue;
      this._measureLabel(ctx, L);
      let sx = this._sx(L.x), sy = this._sy(L.y);
      const pad = L.level === 0 ? 6 : 4;
      // A place near the edge of the plate keeps its whole name inside the neatline, as an atlas would set it,
      // rather than being cut off by the frame. Names whose anchor is off the plate are left out.
      const m = F.f + 10;
      if (sx >= m && sx <= W - m && sy >= m && sy <= H - m) {
        const hw = L.w / 2 + pad, hh = L.h / 2 + pad / 2;
        if (W - 2 * m > 2 * hw) sx = clamp(sx, m + hw, W - m - hw);
        if (H - 2 * m > 2 * hh) sy = clamp(sy, m + hh, H - m - hh);
      }
      L.sx = sx; L.sy = sy;
      const x0 = sx - L.w / 2 - pad, x1 = sx + L.w / 2 + pad;
      const y0 = sy - L.h / 2 - pad / 2, y1 = sy + L.h / 2 + pad / 2;
      if (x1 < F.f || x0 > W - F.f || y1 < F.f || y0 > H - F.f) continue;
      if (hits(x0, y0, x1, y1)) continue;
      placed.push(x0, y0, x1, y1);
      L.target = a;
    }
  }

  _drawLabels(ctx, dt) {
    let animating = false;
    const step = this.reducedMotion ? 1 : dt / 220;
    const th = this.themeCss;
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'left';
    ctx.lineJoin = 'round';
    for (const L of this.labels) {
      if (L.alpha !== L.target) {
        L.alpha = L.alpha < L.target ? Math.min(L.target, L.alpha + step) : Math.max(L.target, L.alpha - step);
        if (L.alpha !== L.target) animating = true;
      }
      if (L.alpha < 0.01 || !L.lines) continue;
      if (L.target === 0) { L.sx = this._sx(L.x); L.sy = this._sy(L.y); }   // fading out: keep it pinned to its place
      this._applyLabelFont(ctx, L);
      const region = L.level === 0;
      ctx.lineWidth = region ? 4 : 3.5;
      ctx.strokeStyle = th.labelHalo;
      ctx.fillStyle = th.label;
      for (let li = 0; li < L.lines.length; li++) {
        const y = L.sy - L.h / 2 + (li + 0.5) * L.lineH;
        const x = L.sx - L.widths[li] / 2;
        const text = L.lines[li];
        const cw = L.charW[li];
        for (const pass of [0, 1]) {
          ctx.globalAlpha = L.alpha * (pass === 0 ? 0.88 : region ? 0.9 : 0.8);
          if (cw) {
            // Manual letter-spacing for browsers without ctx.letterSpacing.
            let cx = x, ci = 0;
            for (const ch of text) {
              if (pass === 0) ctx.strokeText(ch, cx, y); else ctx.fillText(ch, cx, y);
              cx += cw[ci++] + L.spacing;
            }
          } else if (pass === 0) ctx.strokeText(text, x, y);
          else ctx.fillText(text, x, y);
        }
      }
    }
    this._resetFont(ctx);
    ctx.globalAlpha = 1;
    return animating;
  }

  _pointRadiusCss(i) {
    let r = this._pointCss() / 2 * (this.sizes && this.sizes[i] > 0 ? this.sizes[i] : 1);
    if (this.emph && this.emph[i] > 0) r *= 1.15 + 0.85 * clamp(this.emph[i], 0, 1);
    return r;
  }

  _drawHover(ctx) {
    const i = this.hovered;
    if (i < 0 || i === this.selected || i >= this.n) return;
    const p = this._posOf(i);
    if (!p) return;
    const x = this._sx(p[0]), y = this._sy(p[1]);
    const r = this._pointRadiusCss(i) + 3.5;
    ctx.globalAlpha = 1;
    ctx.lineWidth = 3;
    ctx.strokeStyle = this.themeCss.paper;
    ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.stroke();
    ctx.lineWidth = 1.1;
    ctx.strokeStyle = this.themeCss.ink;
    ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.stroke();
  }

  _drawReticle(ctx) {
    const i = this.selected;
    if (i < 0 || i >= this.n) return null;
    const p = this._posOf(i);
    if (!p) return null;
    const x = this._sx(p[0]), y = this._sy(p[1]);
    const r = this._pointRadiusCss(i) + 6;
    const tick = (stroke, width) => {
      ctx.strokeStyle = stroke;
      ctx.lineWidth = width;
      ctx.beginPath();
      ctx.arc(x, y, r, 0, Math.PI * 2);
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        ctx.moveTo(x + dx * (r + 3), y + dy * (r + 3));
        ctx.lineTo(x + dx * (r + 10), y + dy * (r + 10));
      }
      ctx.stroke();
    };
    ctx.globalAlpha = 1;
    ctx.lineCap = 'butt';
    tick(this.themeCss.paper, 3.5);       // paper halo keeps the marker legible over dense ink
    tick(this.themeCss.gilt, 1.3);
    return { x, y };
  }

  _drawFrame(ctx, mark) {
    const W = this.W, H = this.H, F = this.frame, dpr = this.dpr, th = this.themeCss;
    const snap = (v) => (Math.round(v * dpr) + 0.5) / dpr;

    // Mask the band outside the inner rule so points never bleed into the border.
    ctx.globalAlpha = 1;
    ctx.fillStyle = th.paper;
    ctx.beginPath();
    ctx.rect(0, 0, W, H);
    ctx.rect(F.f, F.f, W - 2 * F.f, H - 2 * F.f);
    ctx.fill('evenodd');

    const ix0 = F.f, iy0 = F.f, ix1 = W - F.f, iy1 = H - F.f;

    // Chequered scale strip between the figure band and the inner rule, alternating at each graticule step.
    ctx.fillStyle = th.ink;
    ctx.globalAlpha = this.dark ? 0.7 : 0.82;
    for (const axis of ['x', 'y']) {
      const g = this._graticule(axis);
      const k0 = Math.floor(g.d0 / g.step) - 1, k1 = Math.ceil(g.d1 / g.step) + 1;
      if (k1 - k0 > 4000) continue;
      for (let k = k0; k < k1; k++) {
        if (((k % 2) + 2) % 2) continue;
        let a = this._degToScreen(axis, k * g.step), b = this._degToScreen(axis, (k + 1) * g.step);
        if (a > b) [a, b] = [b, a];
        if (axis === 'x') {
          a = Math.max(a, ix0); b = Math.min(b, ix1);
          if (b <= a) continue;
          ctx.fillRect(a, F.s, b - a, F.f - F.s);
          ctx.fillRect(a, H - F.f, b - a, F.f - F.s);
        } else {
          a = Math.max(a, iy0); b = Math.min(b, iy1);
          if (b <= a) continue;
          ctx.fillRect(F.s, a, F.f - F.s, b - a);
          ctx.fillRect(W - F.f, a, F.f - F.s, b - a);
        }
      }
    }
    // Solid corner squares where the strips meet.
    const cs = F.f - F.s;
    ctx.fillRect(F.s, F.s, cs, cs); ctx.fillRect(W - F.f, F.s, cs, cs);
    ctx.fillRect(F.s, H - F.f, cs, cs); ctx.fillRect(W - F.f, H - F.f, cs, cs);

    // Rules: a heavier outer line and hairlines either side of the strip.
    ctx.globalAlpha = this.dark ? 0.75 : 0.9;
    ctx.strokeStyle = th.ink;
    ctx.lineWidth = 1.25;
    ctx.strokeRect(F.o + 0.5, F.o + 0.5, W - 2 * F.o - 1, H - 2 * F.o - 1);
    ctx.lineWidth = 1 / dpr;
    ctx.strokeRect(snap(F.s), snap(F.s), snap(W - F.s) - snap(F.s), snap(H - F.s) - snap(F.s));
    ctx.strokeRect(snap(F.f), snap(F.f), snap(W - F.f) - snap(F.f), snap(H - F.f) - snap(F.f));

    // Graticule ticks inside the inner rule: long at each step, short at each subdivision.
    ctx.globalAlpha = this.dark ? 0.6 : 0.7;
    ctx.beginPath();
    for (const axis of ['x', 'y']) {
      const g = this._graticule(axis);
      const sub = g.step / g.sub;
      const k0 = Math.ceil(g.d0 / sub - 1e-6), k1 = Math.floor(g.d1 / sub + 1e-6);
      if (k1 - k0 > 4000) continue;
      for (let k = k0; k <= k1; k++) {
        const major = k % g.sub === 0;
        const len = major ? 6 : 3;
        const s = snap(this._degToScreen(axis, k * sub));
        if (axis === 'x') {
          if (s < ix0 + 2 || s > ix1 - 2) continue;
          ctx.moveTo(s, iy0); ctx.lineTo(s, iy0 + len);
          ctx.moveTo(s, iy1); ctx.lineTo(s, iy1 - len);
        } else {
          if (s < iy0 + 2 || s > iy1 - 2) continue;
          ctx.moveTo(ix0, s); ctx.lineTo(ix0 + len, s);
          ctx.moveTo(ix1, s); ctx.lineTo(ix1 - len, s);
        }
      }
    }
    ctx.stroke();

    // Coordinate figures in the border band, old-style Garamond numerals (the face's default figures).
    ctx.globalAlpha = this.dark ? 0.8 : 0.85;
    ctx.fillStyle = th.ink;
    ctx.font = `400 ${F.font}px ${SERIF}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const mid = (F.o + F.s) / 2 + 0.5;
    for (const axis of ['x', 'y']) {
      const g = this._graticule(axis);
      const k0 = Math.ceil(g.d0 / g.step - 1e-6), k1 = Math.floor(g.d1 / g.step + 1e-6);
      if (k1 - k0 > 400) continue;
      let lastEnd = -Infinity;
      const order = [];
      for (let k = k0; k <= k1; k++) order.push(k);
      if (axis === 'y') order.reverse();       // walk top to bottom so spacing checks run in screen order
      for (const k of order) {
        const s = this._degToScreen(axis, k * g.step);
        const lo = axis === 'x' ? ix0 : iy0, hi = axis === 'x' ? ix1 : iy1;
        const text = formatDeg(k * g.step, g.step);
        const w = ctx.measureText(text).width;
        if (s - w / 2 < lo + 4 || s + w / 2 > hi - 4) continue;
        if (s - w / 2 < lastEnd + 8) continue;
        lastEnd = s + w / 2;
        if (axis === 'x') {
          ctx.fillText(text, s, mid);
          ctx.fillText(text, s, H - mid);
        } else {
          ctx.save(); ctx.translate(mid, s); ctx.rotate(-Math.PI / 2); ctx.fillText(text, 0, 0); ctx.restore();
          ctx.save(); ctx.translate(W - mid, s); ctx.rotate(Math.PI / 2); ctx.fillText(text, 0, 0); ctx.restore();
        }
      }
    }

    // The selected passage is also marked on the border, like a plotted position on a chart.
    if (mark) {
      ctx.globalAlpha = 1;
      ctx.fillStyle = th.gilt;
      const tri = (x, y, dx, dy) => {
        const s = 4;
        ctx.beginPath();
        ctx.moveTo(x + dx * s, y + dy * s);
        ctx.lineTo(x - dy * s - dx * s * 0.2, y + dx * s - dy * s * 0.2);
        ctx.lineTo(x + dy * s - dx * s * 0.2, y - dx * s - dy * s * 0.2);
        ctx.closePath();
        ctx.fill();
      };
      if (mark.x > ix0 && mark.x < ix1) { tri(mark.x, iy0 + 1, 0, 1); tri(mark.x, iy1 - 1, 0, -1); }
      if (mark.y > iy0 && mark.y < iy1) { tri(ix0 + 1, mark.y, 1, 0); tri(ix1 - 1, mark.y, -1, 0); }
    }
    ctx.globalAlpha = 1;
  }

  _drawOver(dt) {
    const ctx = this.octx, dpr = this.dpr, W = this.W, H = this.H, F = this.frame;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, W, H);
    ctx.save();
    ctx.beginPath();
    ctx.rect(F.f, F.f, W - 2 * F.f, H - 2 * F.f);
    ctx.clip();
    this._labelTargets(ctx);
    const animating = this._drawLabels(ctx, dt);
    this._drawHover(ctx);
    const mark = this._drawReticle(ctx);
    if (this.fallback) {
      ctx.globalAlpha = 0.85;
      ctx.fillStyle = this.themeCss.ink;
      ctx.font = `italic 400 ${13 * this.labelScale}px ${SERIF}`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'bottom';
      ctx.fillText(W < 640 ? 'Drawn without WebGL 2. The list view has everything the map does.'
        : 'Drawn without WebGL 2, so the map may be slow. The list view offers everything the map does.', W / 2, H - F.f - 12);
      ctx.globalAlpha = 1;
    }
    ctx.restore();
    this._drawFrame(ctx, mark);
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    this._labelsAnimating = animating;
    return animating;
  }

  // ===========================================================================================
  // Interaction

  _setHover(i, x, y) {
    if (i === this.hovered) return;
    this.hovered = i;
    this.host.style.cursor = this.drag?.moved || this.pinch ? 'grabbing' : i >= 0 ? 'pointer' : 'grab';
    this.dirty.over = true;
    this._request();
    this.onHover?.(i, x ?? 0, y ?? 0);
  }

  _onPointerDown(e) {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    this.lastPointerType = e.pointerType;
    if (document.activeElement !== this.host) this.host.focus({ preventScroll: true });
    try { this.host.setPointerCapture(e.pointerId); } catch { /* pointer already gone */ }
    this.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    this.camAnim = null;
    this.inertia = null;
    if (this.pointers.size === 1) {
      this.drag = { id: e.pointerId, sx: e.clientX, sy: e.clientY, lx: e.clientX, ly: e.clientY, t0: now(), moved: false, samples: [], type: e.pointerType };
    } else if (this.pointers.size === 2) {
      this._startPinch();
    }
  }

  _startPinch() {
    const [a, b] = [...this.pointers.values()];
    const rect = this.host.getBoundingClientRect();
    const mx = (a.x + b.x) / 2 - rect.left, my = (a.y + b.y) / 2 - rect.top;
    const v = this.view;
    this.pinch = {
      dist: Math.max(1, Math.hypot(a.x - b.x, a.y - b.y)), scale: v.scale,
      wx: v.cx + (mx - this.W / 2) / v.scale, wy: v.cy + (my - this.H / 2) / v.scale,
    };
    if (this.drag) this.drag.moved = true;    // a pinch is never a tap
    this._interact();
    this._setHover(-1);
  }

  _onPointerMove(e) {
    const p = this.pointers.get(e.pointerId);
    // Track the mouse during drags too, so hover re-picks after release use where the cursor is now.
    if (e.pointerType !== 'touch') this.mouse = { x: e.clientX, y: e.clientY };
    if (!p) {
      if (e.pointerType !== 'touch') {
        this.hoverPending = true;
        this._request();
      }
      return;
    }
    p.x = e.clientX; p.y = e.clientY;
    if (this.pinch && this.pointers.size >= 2) {
      const [a, b] = [...this.pointers.values()];
      const rect = this.host.getBoundingClientRect();
      const mx = (a.x + b.x) / 2 - rect.left, my = (a.y + b.y) / 2 - rect.top;
      const s = clamp(this.pinch.scale * Math.hypot(a.x - b.x, a.y - b.y) / this.pinch.dist, this._minScale(), this._maxScale());
      this._setView(this.pinch.wx - (mx - this.W / 2) / s, this.pinch.wy - (my - this.H / 2) / s, s);
      return;
    }
    const d = this.drag;
    if (!d || d.id !== e.pointerId) return;
    if (!d.moved) {
      const thresh = e.pointerType === 'touch' ? 10 : 5;
      if (Math.hypot(e.clientX - d.sx, e.clientY - d.sy) < thresh) return;
      d.moved = true;
      d.lx = e.clientX; d.ly = e.clientY;   // start panning from here so the map doesn't jump by the threshold
      this._interact();
      this._setHover(-1);
      this.host.style.cursor = 'grabbing';
      return;
    }
    const dx = e.clientX - d.lx, dy = e.clientY - d.ly;
    d.lx = e.clientX; d.ly = e.clientY;
    const v = this.view;
    this._setView(v.cx - dx / v.scale, v.cy - dy / v.scale, v.scale);
    const t = now();
    d.samples.push(t, dx, dy);
    while (d.samples.length > 3 && t - d.samples[0] > 100) d.samples.splice(0, 3);
  }

  _onPointerUp(e, cancelled) {
    if (!this.pointers.has(e.pointerId)) return;
    this.pointers.delete(e.pointerId);
    try { this.host.releasePointerCapture(e.pointerId); } catch { /* already released */ }
    const d = this.drag;

    if (this.pinch) {
      if (this.pointers.size < 2) this.pinch = null;
      if (this.pointers.size === 1) {
        // Continue as a one-finger pan from the remaining finger.
        const [id, p] = [...this.pointers.entries()][0];
        this.drag = { id, sx: p.x, sy: p.y, lx: p.x, ly: p.y, t0: now(), moved: true, samples: [], type: 'touch' };
      } else if (!this.pointers.size) this.drag = null;
      return;
    }
    if (!d || d.id !== e.pointerId) return;
    this.drag = null;
    this.host.style.cursor = this.hovered >= 0 ? 'pointer' : 'grab';
    if (cancelled) return;

    if (!d.moved) {
      if (now() - d.t0 > 650) return;
      const x = e.clientX, y = e.clientY;
      if (d.type === 'touch') {
        const lt = this.lastTap;
        if (lt && now() - lt.t < 320 && Math.hypot(x - lt.x, y - lt.y) < 30) {
          this.lastTap = null;
          this.zoomBy(2, x, y);
          return;
        }
        this.lastTap = { t: now(), x, y };
      }
      this.onClick?.(this.pick(x, y), x, y);
      return;
    }

    // Gentle inertia after a fling.
    if (!this.reducedMotion && d.samples.length >= 3) {
      const s = d.samples;
      const span = Math.max(16, now() - s[0]);
      let sx = 0, sy = 0;
      for (let i = 0; i < s.length; i += 3) { sx += s[i + 1]; sy += s[i + 2]; }
      const vx = sx / span, vy = sy / span;
      if (now() - s[s.length - 3] < 60 && Math.hypot(vx, vy) > 0.25) {
        this.inertia = { vx: clamp(vx, -4, 4), vy: clamp(vy, -4, 4) };
        this._request();
      }
    }
  }

  _onDblClick(e) {
    if (this.lastPointerType === 'touch') return;    // touch double-tap is handled in pointerup
    e.preventDefault();
    this.zoomBy(e.shiftKey ? 0.5 : 2, e.clientX, e.clientY);
  }

  _onWheel(e) {
    e.preventDefault();
    this._interact();
    const unit = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? this.H || 800 : 1;
    const dx = e.deltaX * unit, dy = e.deltaY * unit;
    const rect = this.host.getBoundingClientRect();
    const px = e.clientX - rect.left, py = e.clientY - rect.top;
    if (e.ctrlKey) {
      // Trackpad pinch (and ctrl+wheel) arrives as wheel events with ctrlKey set.
      this._zoomAt(clamp(Math.exp(-dy * 0.01), 0.5, 2), px, py);
    } else {
      if (Math.abs(dx) > Math.abs(dy)) {
        const v = this.view;
        this._setView(v.cx + dx / v.scale, v.cy, v.scale);
      } else {
        this._zoomAt(clamp(Math.exp(-dy * 0.0022), 0.5, 2), px, py);
      }
    }
    this.mouse = { x: e.clientX, y: e.clientY };
  }

  _onKey(e) {
    if (e.target !== this.host || e.altKey || e.metaKey || e.ctrlKey) return;
    const step = e.shiftKey ? 240 : 80;
    switch (e.key) {
      case 'ArrowLeft': this.panBy(step, 0); break;
      case 'ArrowRight': this.panBy(-step, 0); break;
      case 'ArrowUp': this.panBy(0, step); break;
      case 'ArrowDown': this.panBy(0, -step); break;
      case '+': case '=': this.zoomBy(1.5); break;
      case '-': case '_': this.zoomBy(1 / 1.5); break;
      case '0': this.reset(); break;
      default: return;
    }
    e.preventDefault();
  }
}

// ---------------------------------------------------------------------------------------------
// Helpers

// Atlas-style coordinate figure: 20°, 12°30′, 0°04′15″, with a true minus sign.
function formatDeg(v, step) {
  let ts = Math.round(Math.abs(v) * 3600);
  if (ts === 0) return '0°';
  const neg = v < 0;
  const D = Math.floor(ts / 3600);
  ts -= D * 3600;
  const M = Math.floor(ts / 60);
  const S = ts - M * 60;
  let s = `${D}°`;
  if (step < 1 - 1e-9 && (M || S)) s += `${String(M).padStart(2, '0')}′`;
  if (step < 1 / 60 - 1e-9 && S) s += `${String(S).padStart(2, '0')}″`;
  return (neg ? '−' : '') + s;
}

// van Wijk & Nuij, "Smooth and efficient zooming and panning" (2003); same maths as d3.interpolateZoom.
// p = [centreX, centreY, viewport size in world units].
function interpolateZoom(p0, p1, rho = Math.SQRT2) {
  const rho2 = rho * rho, rho4 = rho2 * rho2;
  const [ux0, uy0, w0] = p0, [ux1, uy1, w1] = p1;
  const dx = ux1 - ux0, dy = uy1 - uy0, d2 = dx * dx + dy * dy;
  if (d2 < 1e-12) {
    const S = Math.log(w1 / w0) / rho;
    return { S: Math.abs(S), at: (t) => [ux0 + t * dx, uy0 + t * dy, w0 * Math.exp(rho * t * S)] };
  }
  const d1 = Math.sqrt(d2);
  const b0 = (w1 * w1 - w0 * w0 + rho4 * d2) / (2 * w0 * rho2 * d1);
  const b1 = (w1 * w1 - w0 * w0 - rho4 * d2) / (2 * w1 * rho2 * d1);
  const r0 = Math.log(Math.sqrt(b0 * b0 + 1) - b0);
  const r1 = Math.log(Math.sqrt(b1 * b1 + 1) - b1);
  const S = (r1 - r0) / rho;
  const coshr0 = Math.cosh(r0), sinhr0 = Math.sinh(r0);
  return {
    S: Math.abs(S),
    at: (t) => {
      if (t >= 1) return [ux1, uy1, w1];
      const s = t * S;
      const u = (w0 / (rho2 * d1)) * (coshr0 * Math.tanh(rho * s + r0) - sinhr0);
      return [ux0 + u * dx, uy0 + u * dy, (w0 * coshr0) / Math.cosh(rho * s + r0)];
    },
  };
}

// Marching squares at one threshold over a G×G grid, chaining cell segments into polylines and
// smoothing them with quadratic curves through edge midpoints. Returns a Path2D in world coordinates.
function marchingSquares(v, G, th, ox, oy, cell) {
  // Edge ids: horizontal edge from (x,y) to (x+1,y) = (y*G+x)*2; vertical from (x,y) to (x,y+1) = (y*G+x)*2+1.
  const segA = [], segB = [];
  const H = (x, y) => (y * G + x) * 2;
  const V = (x, y) => (y * G + x) * 2 + 1;
  for (let y = 0; y < G - 1; y++) {
    for (let x = 0; x < G - 1; x++) {
      const a = v[y * G + x], b = v[y * G + x + 1], c = v[(y + 1) * G + x + 1], d = v[(y + 1) * G + x];
      const code = (a >= th ? 8 : 0) | (b >= th ? 4 : 0) | (c >= th ? 2 : 0) | (d >= th ? 1 : 0);
      if (code === 0 || code === 15) continue;
      const T = H(x, y), R = V(x + 1, y), B = H(x, y + 1), L = V(x, y);
      const add = (p, q) => { segA.push(p); segB.push(q); };
      switch (code) {
        case 1: case 14: add(L, B); break;
        case 2: case 13: add(B, R); break;
        case 3: case 12: add(L, R); break;
        case 4: case 11: add(T, R); break;
        case 6: case 9: add(T, B); break;
        case 7: case 8: add(T, L); break;
        case 5: case 10: {
          // Saddle: decide by the cell centre which diagonal pair is joined.
          const centreHigh = (a + b + c + d) / 4 >= th;
          if ((code === 5) === centreHigh) { add(T, L); add(B, R); } else { add(T, R); add(L, B); }
          break;
        }
        default: break;
      }
    }
  }
  const m = segA.length;
  if (!m) return null;

  // Each edge touches at most two segments (one from each neighbouring cell).
  const slots = new Int32Array(G * G * 2 * 2).fill(-1);
  const link = (e, s) => { if (slots[e * 2] < 0) slots[e * 2] = s; else slots[e * 2 + 1] = s; };
  for (let s = 0; s < m; s++) { link(segA[s], s); link(segB[s], s); }
  const other = (e, s) => (slots[e * 2] === s ? slots[e * 2 + 1] : slots[e * 2]);

  const pointOf = (e) => {
    const k = e >> 1, x = k % G, y = (k - x) / G;
    const p0 = v[k];
    if ((e & 1) === 0) {
      const p1 = v[k + 1];
      const t = p1 !== p0 ? clamp((th - p0) / (p1 - p0), 0, 1) : 0.5;
      return [ox + (x + t) * cell, oy + y * cell];
    }
    const p1 = v[k + G];
    const t = p1 !== p0 ? clamp((th - p0) / (p1 - p0), 0, 1) : 0.5;
    return [ox + x * cell, oy + (y + t) * cell];
  };

  const visited = new Uint8Array(m);
  const path = new Path2D();
  let any = false;
  for (let s0 = 0; s0 < m; s0++) {
    if (visited[s0]) continue;
    visited[s0] = 1;
    const fwd = [segA[s0], segB[s0]];
    let cur = s0, e = segB[s0];
    for (;;) {
      const nx = other(e, cur);
      if (nx < 0 || visited[nx]) break;
      visited[nx] = 1;
      e = segA[nx] === e ? segB[nx] : segA[nx];
      fwd.push(e);
      cur = nx;
    }
    const closed = fwd.length > 3 && fwd[fwd.length - 1] === fwd[0];
    let edges = fwd;
    if (!closed) {
      const back = [];
      cur = s0; e = segA[s0];
      for (;;) {
        const nx = other(e, cur);
        if (nx < 0 || visited[nx]) break;
        visited[nx] = 1;
        e = segA[nx] === e ? segB[nx] : segA[nx];
        back.push(e);
        cur = nx;
      }
      edges = back.reverse().concat(fwd);
    } else {
      edges = fwd.slice(0, -1);
    }
    if (edges.length < (closed ? 4 : 3)) continue;   // drop specks
    const pts = edges.map(pointOf);
    const L = pts.length;
    const mid = (i, j) => [(pts[i][0] + pts[j][0]) / 2, (pts[i][1] + pts[j][1]) / 2];
    if (closed) {
      const m0 = mid(L - 1, 0);
      path.moveTo(m0[0], m0[1]);
      for (let i = 0; i < L; i++) {
        const q = mid(i, (i + 1) % L);
        path.quadraticCurveTo(pts[i][0], pts[i][1], q[0], q[1]);
      }
      path.closePath();
    } else {
      path.moveTo(pts[0][0], pts[0][1]);
      for (let i = 1; i < L - 1; i++) {
        const q = mid(i, i + 1);
        path.quadraticCurveTo(pts[i][0], pts[i][1], q[0], q[1]);
      }
      path.lineTo(pts[L - 1][0], pts[L - 1][1]);
    }
    any = true;
  }
  return any ? path : null;
}
