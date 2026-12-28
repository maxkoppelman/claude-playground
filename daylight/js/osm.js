// OpenStreetMap buildings and streets from the Overpass API, projected to local metres.
// Local frame: e = metres east of the place, n = metres north. Heights in metres above ground.

const R = 6371008.8, D = Math.PI / 180;
export const LEVEL_HEIGHT = 3.2;

export function makeProjection(lat0, lon0) {
  const k = Math.cos(lat0 * D);
  return {
    lat0, lon0,
    toLocal: (lat, lon) => [(lon - lon0) * D * R * k, (lat - lat0) * D * R],
    toLatLon: (e, n) => [lat0 + n / (R * D), lon0 + e / (R * D * k)],
  };
}

export function distanceM(lat1, lon1, lat2, lon2) {
  const a = Math.sin((lat2 - lat1) * D / 2) ** 2 + Math.cos(lat1 * D) * Math.cos(lat2 * D) * Math.sin((lon2 - lon1) * D / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(a));
}

export function overpassQuery(lat, lon, radius) {
  const r = Math.round(radius), s = Math.round(radius * 1.15);
  return `[out:json][timeout:25];(way["building"](around:${r},${lat},${lon});relation["building"]["type"="multipolygon"](around:${r},${lat},${lon});way["highway"]["area"!="yes"](around:${s},${lat},${lon}););out body geom qt;`;
}

const ENDPOINTS = ['https://overpass-api.de/api/interpreter', 'https://overpass.private.coffee/api/interpreter'];

export async function fetchOverpass(lat, lon, radius, signal) {
  const body = 'data=' + encodeURIComponent(overpassQuery(lat, lon, radius));
  let lastErr;
  for (const url of ENDPOINTS) {
    try {
      const res = await fetch(url, { method: 'POST', body, signal, headers: { 'Content-Type': 'application/x-www-form-urlencoded' } });
      if (res.status === 429 || res.status === 504) { lastErr = new Error('The map service is busy. Try again in a minute.'); continue; }
      if (!res.ok) { lastErr = new Error(`The map service had a problem (error ${res.status}). Try again in a minute.`); continue; }
      return await res.json();
    } catch (e) {
      if (e.name === 'AbortError') throw e;
      lastErr = new Error('We couldn’t reach the map service. Check your connection, or open a saved place.');
    }
  }
  throw lastErr;
}

/* ---------- Heights ---------- */

// Parse an OSM length: "12", "12 m", "12.5m", "40'", "40 ft", "12'6\"".
export function parseLength(v) {
  if (v == null) return null;
  const s = String(v).trim().replace(',', '.');
  let m = s.match(/^(\d+(?:\.\d+)?)\s*(?:'|ft|feet)\s*(?:(\d+(?:\.\d+)?)\s*(?:"|in))?$/i);
  if (m) return (+m[1] + (m[2] ? +m[2] / 12 : 0)) * 0.3048;
  m = s.match(/^(\d+(?:\.\d+)?)\s*(m|metres|meters)?$/i);
  if (m) return +m[1];
  return null;
}

const num = v => { const x = parseFloat(String(v ?? '').replace(',', '.')); return Number.isFinite(x) ? x : null; };

// Typical heights by building type, used when OSM has neither height nor levels.
const TYPICAL = {
  house: 7, detached: 7, semidetached_house: 7, terrace: 8, bungalow: 4, residential: 9, apartments: 12,
  dormitory: 12, garage: 3, garages: 3, shed: 2.5, carport: 2.5, hut: 3, cabin: 4, roof: 4, kiosk: 3,
  commercial: 10, retail: 6, office: 14, industrial: 9, warehouse: 9, church: 16, cathedral: 25, chapel: 9,
  school: 10, university: 14, college: 14, hospital: 18, hotel: 18, civic: 12, public: 12, train_station: 12,
  parking: 9, service: 3, transformer_tower: 6, greenhouse: 4, stadium: 18, grandstand: 8,
};

export function buildingHeight(tags) {
  let minHeight = parseLength(tags.min_height);
  if (minHeight == null && num(tags['building:min_level']) != null) minHeight = num(tags['building:min_level']) * LEVEL_HEIGHT;
  if (minHeight == null) minHeight = tags.building === 'roof' || tags.building === 'carport' ? 2.4 : 0;
  const h = parseLength(tags.height);
  if (h != null && h > 0) return { height: h, minHeight, source: 'tag', detail: `height ${tags.height}` };
  const lv = num(tags['building:levels']);
  if (lv != null && lv > 0) {
    const roofLv = num(tags['roof:levels']) || 0;
    const roofH = parseLength(tags['roof:height']);
    const height = lv * LEVEL_HEIGHT + (roofH ?? roofLv * LEVEL_HEIGHT * 0.6) + 0.6;
    return { height, minHeight, source: 'levels', detail: `${lv} level${lv === 1 ? '' : 's'}${roofLv ? ` + ${roofLv} in the roof` : ''}` };
  }
  const t = tags.building;
  const height = TYPICAL[t] ?? 8;
  return { height, minHeight: Math.min(minHeight, height - 1), source: 'estimate', detail: t && t !== 'yes' ? `typical height for a ${t.replace(/_/g, ' ')} building` : 'typical height for a building' };
}

/* ---------- Geometry ---------- */

export function ringArea(r) {
  let a = 0;
  for (let i = 0, j = r.length - 1; i < r.length; j = i++) a += (r[j][0] - r[i][0]) * (r[j][1] + r[i][1]);
  return a / 2; // positive when counter-clockwise
}

function cleanRing(pts) {
  const out = [];
  for (const p of pts) { const q = out[out.length - 1]; if (!q || Math.hypot(q[0] - p[0], q[1] - p[1]) > 0.05) out.push(p); }
  if (out.length > 1) { const a = out[0], b = out[out.length - 1]; if (Math.hypot(a[0] - b[0], a[1] - b[1]) < 0.05) out.pop(); }
  return out.length >= 3 ? out : null;
}

// Join relation member ways into closed rings.
function joinRings(ways) {
  const rings = [], pool = ways.map(w => w.slice());
  while (pool.length) {
    let ring = pool.shift();
    let guard = 0;
    while (guard++ < 1000) {
      const a = ring[0], b = ring[ring.length - 1];
      if (a[0] === b[0] && a[1] === b[1]) break;
      const i = pool.findIndex(w => {
        const s = w[0], e = w[w.length - 1];
        return (s[0] === b[0] && s[1] === b[1]) || (e[0] === b[0] && e[1] === b[1]);
      });
      if (i < 0) break;
      const w = pool.splice(i, 1)[0];
      const s = w[0];
      ring = ring.concat((s[0] === b[0] && s[1] === b[1]) ? w.slice(1) : w.slice(0, -1).reverse());
    }
    rings.push(ring);
  }
  return rings;
}

function label(tags) {
  if (tags.name) return tags.name;
  if (tags['addr:housenumber'] && tags['addr:street']) return `${tags['addr:housenumber']} ${tags['addr:street']}`;
  return null;
}

const ROAD_WIDTH = { motorway: 14, trunk: 12, primary: 11, secondary: 10, tertiary: 9, residential: 7, unclassified: 7, living_street: 6, service: 4.5, pedestrian: 6, footway: 2.2, path: 1.8, cycleway: 2.2, steps: 2, track: 3 };

// Turn an Overpass response into an area: buildings with rings in local metres, and streets.
export function parseOverpass(json, lat, lon, radius) {
  const P = makeProjection(lat, lon);
  const proj = g => g.map(p => P.toLocal(p.lat, p.lon));
  const buildings = [], roads = [];
  for (const el of json.elements || []) {
    const tags = el.tags || {};
    if (tags.building && tags.building !== 'no') {
      let outers = [], inners = [];
      if (el.type === 'way' && el.geometry) outers = [proj(el.geometry)];
      else if (el.type === 'relation' && el.members) {
        const ow = [], iw = [];
        for (const m of el.members) if (m.type === 'way' && m.geometry) (m.role === 'inner' ? iw : ow).push(m.geometry.map(p => [p.lat, p.lon]));
        outers = joinRings(ow).map(r => r.map(p => P.toLocal(p[0], p[1])));
        inners = joinRings(iw).map(r => r.map(p => P.toLocal(p[0], p[1])));
      }
      inners = inners.map(cleanRing).filter(Boolean);
      outers.map(cleanRing).filter(Boolean).forEach((outer, k) => {
        if (ringArea(outer) < 0) outer.reverse();
        const holes = inners.filter(h => pointInRing(h[0], outer)).map(h => (ringArea(h) > 0 ? h.slice().reverse() : h));
        const hgt = buildingHeight(tags);
        buildings.push({
          id: el.type[0] + el.id + (k ? '.' + k : ''), osm: `${el.type}/${el.id}`, name: label(tags), kind: tags.building,
          outer, holes, height: hgt.height, osmHeight: hgt.height, minHeight: hgt.minHeight,
          source: hgt.source, detail: hgt.detail, area: Math.abs(ringArea(outer)),
        });
      });
    } else if (tags.highway && el.type === 'way' && el.geometry) {
      const w = ROAD_WIDTH[tags.highway];
      if (w) roads.push({ kind: tags.highway, width: w, pts: proj(el.geometry), name: tags.name || null });
    }
  }
  return { lat, lon, radius, buildings, roads };
}

export function pointInRing(p, ring) {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i], [xj, yj] = ring[j];
    if ((yi > p[1]) !== (yj > p[1]) && p[0] < (xj - xi) * (p[1] - yi) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

// A user-added box (building or tree) as a footprint ring.
export function boxRing(b) {
  const c = Math.cos(b.rot * D), s = Math.sin(b.rot * D), w = b.w / 2, d = b.d / 2;
  return [[-w, -d], [w, -d], [w, d], [-w, d]].map(([x, y]) => [b.e + x * c - y * s, b.n + x * s + y * c]);
}
