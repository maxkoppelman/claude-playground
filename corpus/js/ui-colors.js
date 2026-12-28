// Map colours: muted atlas tints for documents and regions, and a date ramp.
// Produces the rgba Uint8Array that CorpusMap.setColors() expects, plus CSS strings for the key.

const DOC_HEX = ['#2F5D8A', '#9E3D4F', '#2E7D6B', '#B07A1F', '#6B4C8A', '#556270',
  '#A0522D', '#6E8B5E', '#2A7F8F', '#7A5C3E', '#B5657A', '#3F4A8A'];
// Night versions of the same twelve hues: lighter but still saturated, so documents stay distinguishable on the
// night sky (mixing toward starlight washed them all toward the same grey).
const DOC_HEX_DARK = ['#86AEDB', '#E08A9B', '#6FC4AB', '#E4B566', '#B39AE0', '#A7B3C4',
  '#E0966F', '#ABC993', '#70C7D6', '#CDA986', '#EDA1B6', '#97A3E8'];
export const PALETTE_SIZE = DOC_HEX.length;

const hexToRgb = (hex) => { const v = parseInt(hex.slice(1), 16); return [(v >> 16) & 255, (v >> 8) & 255, v & 255]; };
const mix = (a, b, t) => [0, 1, 2].map((i) => Math.round(a[i] + (b[i] - a[i]) * t));
export const css = (rgb) => `rgb(${rgb[0]} ${rgb[1]} ${rgb[2]})`;

// Light theme ramp: faint slate-blue (old) to deep ink-madder (new). Dark: dim blue to warm starlight.
const RAMP_LIGHT = ['#A9BBCC', '#5F7598', '#6B3A63', '#7A2338'].map(hexToRgb);
const RAMP_DARK = ['#2F4A78', '#5D74A8', '#B79AB0', '#F1DFB0'].map(hexToRgb);

function rampAt(stops, t) {
  const x = Math.min(1, Math.max(0, t)) * (stops.length - 1);
  const i = Math.min(stops.length - 2, Math.floor(x));
  return mix(stops[i], stops[i + 1], x - i);
}

const cache = new Map();
export function paletteFor(dark) {
  const key = dark ? 'd' : 'l';
  if (cache.has(key)) return cache.get(key);
  const docs = (dark ? DOC_HEX_DARK : DOC_HEX).map(hexToRgb);
  const other = dark ? hexToRgb('#5E6B84') : hexToRgb('#8C979D');
  const stops = dark ? RAMP_DARK : RAMP_LIGHT;
  const lut = [];
  for (let i = 0; i < 256; i++) lut.push(rampAt(stops, i / 255));
  const p = { docs, other, lut, rampCss: stops.map(css) };
  cache.set(key, p);
  return p;
}

// Which documents get their own colour. With 12 or fewer documents, each gets one;
// otherwise the 11 largest do and the rest share a neutral "other" ink, so the key never lies.
export function docSlots(counts) {
  const n = counts.length;
  const slots = new Int32Array(n).fill(-1);
  if (n <= PALETTE_SIZE) { for (let i = 0; i < n; i++) slots[i] = counts[i] > 0 ? i : -1; return slots; }
  const order = Array.from({ length: n }, (_, i) => i).filter((i) => counts[i] > 0).sort((a, b) => counts[b] - counts[a]);
  order.slice(0, PALETTE_SIZE - 1).sort((a, b) => a - b).forEach((d, k) => { slots[d] = k; });
  return slots;
}

// mode: 'doc' | 'region' | 'date'
// regionOrd maps a cluster index (Layout.coarse values) to its ordinal among regions.
export function computeColors({ n, mode, docOf, slots, coarse, regionOrd, docT, dark }) {
  const P = paletteFor(dark);
  const out = new Uint8Array(n * 4);
  const pal = P.docs, other = P.other, lut = P.lut, m = pal.length;
  for (let i = 0; i < n; i++) {
    let c = other;
    const d = docOf[i];
    if (mode === 'region') {
      if (coarse && i < coarse.length) {
        const ci = coarse[i];
        const ord = ci >= 0 && regionOrd && ci < regionOrd.length ? regionOrd[ci] : -1;
        if (ord >= 0) c = pal[ord % m];
      }
    } else if (mode === 'date') {
      const t = d >= 0 && docT ? docT[d] : NaN;
      if (!Number.isNaN(t)) c = lut[Math.round(t * 255)];
    } else {
      const s = d >= 0 && slots ? slots[d] : -1;
      if (s >= 0) c = pal[s];
    }
    const o = i * 4;
    out[o] = c[0]; out[o + 1] = c[1]; out[o + 2] = c[2]; out[o + 3] = 255;
  }
  return out;
}

export function docColorCss(slot, dark) {
  const P = paletteFor(dark);
  return css(slot >= 0 ? P.docs[slot % P.docs.length] : P.other);
}
export function regionColorCss(ord, dark) {
  const P = paletteFor(dark);
  return css(ord >= 0 ? P.docs[ord % P.docs.length] : P.other);
}
export function rampGradientCss(dark) {
  return `linear-gradient(90deg, ${paletteFor(dark).rampCss.join(', ')})`;
}
