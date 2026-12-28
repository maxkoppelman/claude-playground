// Finding a place: address search (Nominatim), time zone lookup (Open-Meteo), and a small
// OpenStreetMap tile map for dropping a pin.
// Nominatim policy: at most one request a second, no search-as-you-type, results cached, attribution shown.

import { validZone } from './sun.js';
import { pref } from './store.js';

let lastSearch = 0;
const memo = new Map(pref.get('geocache', []));

export async function geocode(q, signal) {
  q = q.trim();
  const coord = q.match(/^\s*(-?\d{1,2}(?:\.\d+)?)\s*[,\s]\s*(-?\d{1,3}(?:\.\d+)?)\s*$/);
  if (coord) {
    const lat = +coord[1], lon = +coord[2];
    if (Math.abs(lat) <= 85 && Math.abs(lon) <= 180) return [{ name: `${lat.toFixed(5)}, ${lon.toFixed(5)}`, lat, lon }];
  }
  const key = q.toLowerCase();
  if (memo.has(key)) return memo.get(key);
  const wait = lastSearch + 1100 - Date.now();
  if (wait > 0) await new Promise(r => setTimeout(r, wait));
  lastSearch = Date.now();
  const url = 'https://nominatim.openstreetmap.org/search?format=jsonv2&limit=6&q=' + encodeURIComponent(q);
  let res;
  try { res = await fetch(url, { signal, headers: { Accept: 'application/json' } }); }
  catch (e) { if (e.name === 'AbortError') throw e; throw new Error('Searching needs an internet connection. You can still open a saved place or try the example.'); }
  if (!res.ok) throw new Error(res.status === 429 ? 'Search is busy. Wait a few seconds and try again.' : `Search had a problem (error ${res.status}). Try again in a moment.`);
  const out = (await res.json()).map(r => ({ name: r.display_name, lat: +r.lat, lon: +r.lon, type: r.type }));
  memo.set(key, out);
  pref.set('geocache', [...memo].slice(-40));
  return out;
}

// IANA time zone for a coordinate. Falls back to null when offline.
export async function lookupZone(lat, lon, signal) {
  const url = `https://api.open-meteo.com/v1/forecast?latitude=${lat.toFixed(4)}&longitude=${lon.toFixed(4)}&timezone=auto&forecast_days=1&current=is_day`;
  try {
    const res = await fetch(url, { signal });
    if (!res.ok) return null;
    const j = await res.json();
    return j.timezone && validZone(j.timezone) && j.timezone !== 'GMT' ? j.timezone : (j.timezone === 'GMT' ? 'Etc/GMT' : null);
  } catch { return null; }
}

export function deviceLocation() {
  return new Promise((resolve, reject) => {
    if (!navigator.geolocation) return reject(new Error('This browser can’t share your location. Search for an address instead.'));
    navigator.geolocation.getCurrentPosition(
      p => resolve({ lat: p.coords.latitude, lon: p.coords.longitude, accuracy: p.coords.accuracy }),
      e => reject(new Error(e.code === 1 ? 'Location access is turned off for this site. Search for an address or drop a pin instead.' : 'Your location is not available right now. Search for an address instead.')),
      { enableHighAccuracy: true, timeout: 12000, maximumAge: 60000 });
  });
}

/* ---------- Pin map ---------- */

const TILE = 256;
const lon2x = (lon, z) => (lon + 180) / 360 * TILE * 2 ** z;
const lat2y = (lat, z) => { const s = Math.sin(lat * Math.PI / 180); return (0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * TILE * 2 ** z; };
const x2lon = (x, z) => x / (TILE * 2 ** z) * 360 - 180;
const y2lat = (y, z) => { const n = Math.PI - 2 * Math.PI * y / (TILE * 2 ** z); return 180 / Math.PI * Math.atan(Math.sinh(n)); };

export function pinMap(el, { lat, lon, z = 16, onPin }) {
  const tiles = el.querySelector('.tiles'), pin = el.querySelector('.pin');
  let cx = lon2x(lon, z), cy = lat2y(lat, z), pinLL = null;
  const imgs = new Map();
  function render() {
    const w = el.clientWidth, h = el.clientHeight, n = 2 ** z;
    const x0 = cx - w / 2, y0 = cy - h / 2, seen = new Set();
    for (let tx = Math.floor(x0 / TILE); tx <= Math.floor((x0 + w) / TILE); tx++) {
      for (let ty = Math.floor(y0 / TILE); ty <= Math.floor((y0 + h) / TILE); ty++) {
        if (ty < 0 || ty >= n) continue;
        const wx = ((tx % n) + n) % n, key = `${z}/${wx}/${ty}`;
        const id = `${key}@${tx}`;
        seen.add(id);
        let img = imgs.get(id);
        if (!img) {
          img = new Image(TILE, TILE); img.alt = ''; img.decoding = 'async'; img.draggable = false;
          img.src = `https://tile.openstreetmap.org/${key}.png`;
          tiles.appendChild(img); imgs.set(id, img);
        }
        img.style.transform = `translate(${Math.round(tx * TILE - x0)}px,${Math.round(ty * TILE - y0)}px)`;
      }
    }
    for (const [id, img] of imgs) if (!seen.has(id)) { img.remove(); imgs.delete(id); }
    if (pinLL) {
      pin.hidden = false;
      pin.style.transform = `translate(${lon2x(pinLL[1], z) - x0}px,${lat2y(pinLL[0], z) - y0}px)`;
    } else pin.hidden = true;
  }
  function zoomBy(dz, ax = el.clientWidth / 2, ay = el.clientHeight / 2) {
    const nz = Math.max(3, Math.min(19, z + dz));
    if (nz === z) return;
    const px = cx - el.clientWidth / 2 + ax, py = cy - el.clientHeight / 2 + ay;
    const lo = x2lon(px, z), la = y2lat(py, z);
    z = nz;
    cx = lon2x(lo, z) - ax + el.clientWidth / 2; cy = lat2y(la, z) - ay + el.clientHeight / 2;
    render();
  }
  function drop(ax, ay) {
    const px = cx - el.clientWidth / 2 + ax, py = cy - el.clientHeight / 2 + ay;
    pinLL = [y2lat(py, z), x2lon(px, z)];
    render();
    onPin && onPin({ lat: pinLL[0], lon: pinLL[1] });
  }
  const ptrs = new Map();
  let moved = 0, pinchD = 0;
  el.addEventListener('pointerdown', e => { el.setPointerCapture(e.pointerId); ptrs.set(e.pointerId, [e.clientX, e.clientY]); moved = 0; if (ptrs.size === 2) { const [a, b] = [...ptrs.values()]; pinchD = Math.hypot(a[0] - b[0], a[1] - b[1]); } });
  el.addEventListener('pointermove', e => {
    const p = ptrs.get(e.pointerId); if (!p) return;
    if (ptrs.size === 1) { cx -= e.clientX - p[0]; cy -= e.clientY - p[1]; moved += Math.abs(e.clientX - p[0]) + Math.abs(e.clientY - p[1]); render(); }
    ptrs.set(e.pointerId, [e.clientX, e.clientY]);
    if (ptrs.size === 2) {
      moved = 99;
      const [a, b] = [...ptrs.values()], d = Math.hypot(a[0] - b[0], a[1] - b[1]);
      if (pinchD && (d / pinchD > 1.6 || d / pinchD < 0.62)) { const r = el.getBoundingClientRect(); zoomBy(d > pinchD ? 1 : -1, (a[0] + b[0]) / 2 - r.left, (a[1] + b[1]) / 2 - r.top); pinchD = d; }
    }
  });
  const up = e => {
    if (ptrs.size === 1 && moved < 6 && e.type === 'pointerup') { const r = el.getBoundingClientRect(); drop(e.clientX - r.left, e.clientY - r.top); }
    ptrs.delete(e.pointerId);
  };
  el.addEventListener('pointerup', up); el.addEventListener('pointercancel', up);
  el.addEventListener('wheel', e => { e.preventDefault(); const r = el.getBoundingClientRect(); zoomBy(e.deltaY < 0 ? 1 : -1, e.clientX - r.left, e.clientY - r.top); }, { passive: false });
  el.addEventListener('keydown', e => {
    const k = e.key, step = e.shiftKey ? 200 : 60;
    if (k === 'ArrowLeft') cx -= step; else if (k === 'ArrowRight') cx += step;
    else if (k === 'ArrowUp') cy -= step; else if (k === 'ArrowDown') cy += step;
    else if (k === '+' || k === '=') return zoomBy(1);
    else if (k === '-' || k === '_') return zoomBy(-1);
    else if (k === 'Enter' || k === ' ') { e.preventDefault(); return drop(el.clientWidth / 2, el.clientHeight / 2); }
    else return;
    e.preventDefault(); render();
  });
  new ResizeObserver(render).observe(el);
  render();
  return {
    zoomIn: () => zoomBy(1), zoomOut: () => zoomBy(-1),
    setCenter(la, lo) { cx = lon2x(lo, z); cy = lat2y(la, z); render(); },
    get pin() { return pinLL && { lat: pinLL[0], lon: pinLL[1] }; },
  };
}
