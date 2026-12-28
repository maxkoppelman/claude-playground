// Direct-sun analysis by ray casting against extruded footprints.
// A spot receives direct sun when the sun's centre is above the horizon, in front of the spot's
// surface (for a window), and the ray from the spot toward the sun meets no building or box.

import { sunPosition, sunVector, dayBounds, zoneOffset } from './sun.js';
import { pointInRing, boxRing } from './osm.js';

const D = Math.PI / 180;

// Build obstacle records from an area and the user's boxes.
export function obstacles(buildings, boxes = []) {
  const out = [];
  const add = (id, rings, h0, h1, ref) => {
    let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
    for (const [x, y] of rings[0]) { minX = Math.min(minX, x); maxX = Math.max(maxX, x); minY = Math.min(minY, y); maxY = Math.max(maxY, y); }
    if (h1 > h0) out.push({ id, rings, h0, h1, minX, maxX, minY, maxY, ref });
  };
  for (const b of buildings) add(b.id, [b.outer, ...(b.holes || [])], b.minHeight || 0, b.height, b);
  for (const x of boxes) add(x.id, [boxRing(x)], x.kind === 'tree' ? Math.min(x.trunk ?? 2, x.h - 0.5) : 0, x.h, x);
  return out;
}

function segHit(ax, ay, bx, by, cx, cy, dx, dy) {
  const rX = bx - ax, rY = by - ay, sX = dx - cx, sY = dy - cy;
  const den = rX * sY - rY * sX;
  if (Math.abs(den) < 1e-12) return false;
  const qx = cx - ax, qy = cy - ay;
  const t = (qx * sY - qy * sX) / den, u = (qx * rY - qy * rX) / den;
  return t >= 0 && t <= 1 && u >= 0 && u <= 1;
}

function insideShape(p, rings) {
  if (!pointInRing(p, rings[0])) return false;
  for (let i = 1; i < rings.length; i++) if (pointInRing(p, rings[i])) return false;
  return true;
}

// Does the ray from p (e, n, u) along unit direction s hit obstacle o?
export function hits(o, p, s) {
  if (s.u <= 0) return false;
  const tb = (o.h1 - p.u) / s.u;
  if (tb < 0) return false;
  const ta = Math.max(0, (o.h0 - p.u) / s.u);
  if (ta > tb) return false;
  const ax = p.e + ta * s.e, ay = p.n + ta * s.n, bx = p.e + tb * s.e, by = p.n + tb * s.n;
  if (Math.max(ax, bx) < o.minX || Math.min(ax, bx) > o.maxX || Math.max(ay, by) < o.minY || Math.min(ay, by) > o.maxY) return false;
  if (insideShape([ax, ay], o.rings)) return true;
  for (const r of o.rings) {
    for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
      if (segHit(ax, ay, bx, by, r[j][0], r[j][1], r[i][0], r[i][1])) return true;
    }
  }
  return false;
}

// The ray's start: lifted off the surface so it does not hit the wall or roof it sits on.
export function origin(spot) {
  const nrm = spot.normal || [0, 0, 1];
  return { e: spot.e + nrm[0] * 0.25, n: spot.n + nrm[1] * 0.25, u: spot.h + nrm[2] * 0.25 };
}

// Scene sun vector (x east, y up, z south) to analysis frame (e, n, u).
export const toENU = v => ({ e: v.x, n: -v.z, u: v.y });

// Light state of a spot for a sun direction: 'night', 'behind' (sun behind the window), 'blocked' or 'sun'.
export function lightAt(spot, s, obs) {
  if (s.u <= 0) return { state: 'night' };
  if (spot.normal && spot.normal[0] * s.e + spot.normal[1] * s.n + spot.normal[2] * s.u <= 0.0) return { state: 'behind' };
  const p = origin(spot);
  for (const o of obs) if (hits(o, p, s)) return { state: 'blocked', by: o };
  return { state: 'sun' };
}

// One local day for one spot. Times are UTC ms. step in minutes.
export function analyseDay(spot, { y, m, d }, place, obs, step = 2) {
  const { start, end } = dayBounds(y, m, d, place.tz);
  const samples = [], intervals = [], blockers = new Map();
  let lit = 0, possible = 0, daylight = 0, first = null, last = null, open = null;
  for (let t = start; t < end; t += step * 60000) {
    const pos = sunPosition(t, place.lat, place.lon);
    const s = toENU(sunVector(pos));
    const r = pos.altitude > 0 ? lightAt(spot, s, obs) : { state: 'night' };
    samples.push({ t, state: r.state });
    if (r.state !== 'night') daylight += step;
    if (r.state === 'sun' || r.state === 'blocked') possible += step;
    if (r.state === 'blocked') blockers.set(r.by.id, (blockers.get(r.by.id) || 0) + step);
    if (r.state === 'sun') {
      lit += step;
      if (first == null) first = t;
      last = t + step * 60000;
      if (open == null) open = t;
    } else if (open != null) { intervals.push([open, t]); open = null; }
  }
  if (open != null) intervals.push([open, end]);
  let mainBlocker = null, most = 0;
  for (const [id, min] of blockers) if (min > most) { most = min; mainBlocker = id; }
  return { start, end, step, samples, intervals, lit, possible, daylight, first, last, mainBlocker, mainBlockerMinutes: most };
}

// Minutes of direct sun in each local clock hour on the 21st of each month.
// Returns grid[month 0..11][hour 0..23] in minutes, plus daylight totals.
export function analyseYear(spot, year, place, obs, step = 5) {
  const grid = [], sky = [], totals = [];
  for (let m = 1; m <= 12; m++) {
    const row = new Array(24).fill(0), skyRow = new Array(24).fill(0);
    const { start, end } = dayBounds(year, m, 21, place.tz);
    const o0 = zoneOffset(start, place.tz), o1 = zoneOffset(end - 1, place.tz);
    let total = 0;
    for (let t = start + step * 30000; t < end; t += step * 60000) {
      const pos = sunPosition(t, place.lat, place.lon);
      if (pos.altitude <= 0) continue;
      const off = o0 === o1 ? o0 : zoneOffset(t, place.tz);
      const hour = Math.floor((((t / 60000 + off) % 1440) + 1440) % 1440 / 60);
      skyRow[hour] += step;
      if (lightAt(spot, toENU(sunVector(pos)), obs).state === 'sun') { row[hour] += step; total += step; }
    }
    grid.push(row.map(v => Math.min(60, v)));
    sky.push(skyRow.map(v => Math.min(60, v)));
    totals.push(total);
  }
  return { year, grid, sky, totals };
}

const POINTS = ['north', 'north-north-east', 'north-east', 'east-north-east', 'east', 'east-south-east', 'south-east', 'south-south-east', 'south', 'south-south-west', 'south-west', 'west-south-west', 'west', 'west-north-west', 'north-west', 'north-north-west'];
const POINTS8 = ['north', 'north-east', 'east', 'south-east', 'south', 'south-west', 'west', 'north-west'];
export const compass = (az, fine = false) => fine ? POINTS[Math.round(((az % 360) + 360) % 360 / 22.5) % 16] : POINTS8[Math.round(((az % 360) + 360) % 360 / 45) % 8];

// Azimuth a window faces, from its normal.
export const facing = spot => spot.normal ? ((Math.atan2(spot.normal[0], spot.normal[1]) / D) + 360) % 360 : null;

export function formatDuration(min) {
  const h = Math.floor(min / 60), m = Math.round(min % 60);
  if (!h) return `${m} min`;
  if (!m) return `${h} h`;
  return `${h} h ${m} min`;
}
