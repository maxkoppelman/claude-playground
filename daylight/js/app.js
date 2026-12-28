// Daylight: wiring between place, buildings, sun, scene and the answer.

import { sunPosition, sunVector, sunTimes, dayBounds, zonedParts, zonedToUTC, formatClock, zoneLabel, zoneFromLongitude, validZone } from './sun.js';
import { fetchOverpass, parseOverpass, makeProjection, distanceM, pointInRing, ringArea } from './osm.js';
import { obstacles, analyseDay, analyseYear, lightAt, toENU, compass, facing, formatDuration } from './shade.js';
import { createScene } from './scene.js';
import { geocode, lookupZone, deviceLocation, pinMap } from './place.js';
import { renderTable, gridCanvas } from './grid.js';
import * as store from './store.js';

const $ = id => document.getElementById(id);
const D = Math.PI / 180;
const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;

const S = {
  place: null,            // { name, lat, lon, tz, tzNote }
  radius: store.pref.get('radius', 200),
  area: null,             // parsed area (local metres)
  areaMeta: null,         // { fetchedAt, key, sample }
  heights: new Map(),     // building id -> corrected height
  boxes: [],              // added boxes, local coords
  spots: { A: null, B: null },
  mode: 'A',
  selected: null,
  date: null,             // { y, m, d }
  minutes: 720,           // minutes since local midnight (elapsed, so DST days work)
  yearSpot: 'A',
  obs: [],
  day: { A: null, B: null },
  year: { A: null, B: null },
  times: null,
};

/* ---------- scene ---------- */

const scene = createScene($('stage'), { onPick });

/* ---------- helpers ---------- */

const fmtDate = ({ y, m, d }, opts = { day: 'numeric', month: 'long' }) => new Intl.DateTimeFormat(undefined, { ...opts, timeZone: 'UTC' }).format(Date.UTC(y, m - 1, d));
const iso = ({ y, m, d }) => `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
const parseISO = s => { const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s || ''); return m ? { y: +m[1], m: +m[2], d: +m[3] } : null; };
const clock = t => formatClock(t, S.place.tz).replace(/\s?([AP])\.?M\.?/i, (m, x) => ' ' + x.toLowerCase() + 'm');
const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const round1 = x => Math.round(x * 10) / 10;
// Friendlier figures for sentences: durations and clock times to the nearest 5 minutes.
const round5 = m => Math.round(m / 5) * 5;
const dur = m => m > 0 && m < 5 ? 'a few minutes' : formatDuration(round5(m));
const clock5 = t => clock(Math.round(t / 300000) * 300000);
// "Eastern Time" rather than "America/New_York", where the browser knows the name.
function zoneName(tz) {
  // Estimated zones are Etc/GMT±N, whose sign is inverted: Etc/GMT+5 is five hours behind GMT.
  const etc = /^Etc\/GMT(?:([+-])(\d+))?$/.exec(tz);
  if (etc) return etc[1] ? `GMT${etc[1] === '+' ? '−' : '+'}${etc[2]}` : 'GMT';
  try {
    const n = new Intl.DateTimeFormat(undefined, { timeZone: tz, timeZoneName: 'longGeneric' }).formatToParts(Date.now()).find(p => p.type === 'timeZoneName');
    if (n && !/^GMT|^UTC/.test(n.value)) return n.value;
  } catch (e) { /* older browsers */ }
  return tz.split('/').pop().replace(/_/g, ' ') + ' time';
}
// Where the sun is, in words: "low in the west", "high in the south".
function sunWords(alt, az) {
  const dir = compass(az);
  if (alt <= 0) return alt > -6 ? 'just set or about to rise' : 'below the horizon';
  if (alt < 1) return `on the horizon in the ${dir}`;
  if (alt < 12) return `low in the ${dir}`;
  if (alt < 35) return `in the ${dir}`;
  if (alt < 70) return `high in the ${dir}`;
  return 'almost overhead';
}
const noonWords = alt => alt >= 60 ? 'high in the sky' : alt >= 35 ? 'fairly high' : alt >= 15 ? 'low in the sky' : 'very low, close to the horizon';

let busyTimer;
function busy(msg, kind) {
  const el = $('busy');
  clearTimeout(busyTimer);
  if (!msg) { el.hidden = true; return; }
  el.textContent = msg; el.hidden = false; el.classList.toggle('err', kind === 'err');
  if (kind) busyTimer = setTimeout(() => { el.hidden = true; }, kind === 'err' ? 7000 : 2600);
}

function buildings() {
  if (!S.area) return [];
  return S.area.buildings.map(b => S.heights.has(b.id) ? { ...b, height: Math.max(b.minHeight + 0.5, S.heights.get(b.id)), edited: true } : b);
}
const findBuilding = id => buildings().find(b => b.id === id) || S.boxes.find(b => b.id === id);
function centroid(ring) { let e = 0, n = 0; for (const p of ring) { e += p[0]; n += p[1]; } return [e / ring.length, n / ring.length]; }
function nameOf(o) {
  if (!o) return 'a building';
  if (o.kind === 'tree' && o.w) return 'the tree you added';
  if (o.w) return 'the building you added';
  return o.name || null;
}

/* ---------- places ---------- */

async function openPlace(p, { spots, date, time, fromUrl } = {}) {
  hideResults();
  S.place = { name: p.name, lat: p.lat, lon: p.lon, tz: p.tz || null };
  S.selected = null; S.spots = { A: null, B: null };
  document.body.dataset.state = 'loading';
  $('placeBox').hidden = false;
  $('placeName').textContent = p.name;
  $('placeMeta').textContent = 'Finding the buildings nearby…';
  busy('Finding the buildings nearby…');
  try {
    const zp = S.place.tz && validZone(S.place.tz) ? Promise.resolve(S.place.tz) : lookupZone(p.lat, p.lon);
    const [raw, tz] = await Promise.all([p.sample ? Promise.resolve(p.sample) : loadArea(p.lat, p.lon, S.radius), zp]);
    if (tz) { S.place.tz = tz; S.place.tzNote = null; }
    else { S.place.tz = zoneFromLongitude(p.lon); S.place.tzNote = 'We couldn’t look up the local time zone, so times are a rough guess and could be off by an hour or more. Connect to the internet once to fix this.'; }
    const radius = p.sample ? p.sample.radius : S.radius;
    S.area = parseOverpass(raw, p.lat, p.lon, radius);
    S.areaMeta = { fetchedAt: raw.fetchedAt || raw.osm_base || (raw.osm3s && raw.osm3s.timestamp_osm_base), sample: !!p.sample };
    await loadEdits();
    if (p.unnamed) await nameFromStreet(p.unnamed);
    let nightNow = false;
    if (!S.date) {
      const now = zonedParts(Date.now(), S.place.tz);
      S.date = { y: now.year, m: now.month, d: now.day };
      S.minutes = now.hour * 60 + now.minute;
      if (sunPosition(Date.now(), p.lat, p.lon).altitude < 0) {
        const tm = sunTimes(S.date.y, S.date.m, S.date.d, p.lat, p.lon, S.place.tz);
        if (tm.noon) { S.minutes = Math.round((tm.noon - dayBounds(S.date.y, S.date.m, S.date.d, S.place.tz).start) / 300000) * 5; nightNow = true; }
      }
    }
    if (date) S.date = date;
    S.minutes = time != null ? time : S.minutes;
    if (time && time.clock) S.minutes = clockToMinutes(time.clock);
    if (spots) S.spots = spots;
    else S.spots.A = suggestSpot();
    document.body.dataset.state = 'ready';
    scene.setArea(S.area, buildings(), S.boxes);
    const o = S.spots.A || { e: 0, n: 0 };
    scene.frame(o.e, o.n);
    setMode(S.spots.A && !fromUrl ? 'A' : S.mode);
    renderPlaceMeta();
    recompute();
    busy(S.area.buildings.length ? null : 'No buildings are mapped here yet. Use Add building to sketch the ones around you.', S.area.buildings.length ? null : 'err');
    if (!S.area.buildings.length) setMode('box');
    else if (!spots) hint((nightNow ? 'It’s night there now, so we’re showing midday. ' : '') + (S.spots.A ? 'We started you on a sunny-side window. Choose any wall, roof or patch of ground to try somewhere else.' : 'Choose a wall, roof or patch of ground to see how much sun it gets.'));
    else hint('');
  } catch (e) {
    console.error(e);
    document.body.dataset.state = S.area ? 'ready' : 'empty';
    $('placeMeta').textContent = '';
    busy(e.message || 'We couldn’t load this place. Try again in a moment.', 'err');
  }
}

// Pins and device locations have no address: name them after the nearest named street, so saved places differ.
async function nameFromStreet(prefix) {
  let best = null, bd = Infinity;
  for (const r of S.area.roads || []) if (r.name) for (const [e, n] of r.pts) { const d = Math.hypot(e, n); if (d < bd) { bd = d; best = r.name; } }
  if (!best) return;
  S.place.name = `${prefix} near ${best}`;
  $('placeName').textContent = S.place.name;
  const rec = (await store.getAll('areas')).find(a => a.key === store.areaKey(S.place.lat, S.place.lon, S.radius));
  if (rec && rec.name !== S.place.name) { await store.put('areas', { ...rec, name: S.place.name }); renderSaved(); }
}

async function loadArea(lat, lon, radius, force = false) {
  const all = await store.getAll('areas');
  if (!force) {
    const hit = all.filter(a => a.radius >= radius && distanceM(lat, lon, a.lat, a.lon) + radius <= a.radius + 25)
      .sort((a, b) => b.fetchedAt - a.fetchedAt)[0];
    if (hit) return { ...hit.raw, fetchedAt: hit.fetchedAt, cached: true };
  }
  if (!navigator.onLine) throw new Error('You’re offline, and this place isn’t saved on this device yet.');
  const raw = await fetchOverpass(lat, lon, radius);
  const fetchedAt = Date.now();
  await store.put('areas', { key: store.areaKey(lat, lon, radius), lat, lon, radius, name: S.place.name, fetchedAt, raw });
  renderSaved();
  return { ...raw, fetchedAt };
}

async function loadEdits() {
  S.heights = new Map((await store.getAll('heights')).map(h => [h.id, h.height]));
  const P = makeProjection(S.place.lat, S.place.lon);
  S.boxes = (await store.getAll('boxes')).map(b => { const [e, n] = P.toLocal(b.lat, b.lon); return { ...b, e, n }; })
    .filter(b => Math.hypot(b.e, b.n) < S.area.radius * 1.3);
}

function renderPlaceMeta() {
  const when = S.areaMeta.fetchedAt ? new Date(typeof S.areaMeta.fetchedAt === 'number' ? S.areaMeta.fetchedAt : S.areaMeta.fetchedAt).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' }) : '';
  const n = S.area.buildings.length, est = S.area.buildings.filter(b => b.source === 'estimate').length;
  const parts = [`${n} building${n === 1 ? '' : 's'} nearby. Times are in ${zoneName(S.place.tz)}.`];
  if (S.place.tzNote) parts.push(S.place.tzNote);
  if (S.areaMeta.sample) parts.push('This is a sample area.');
  else if (when) parts.push(`Map data from ${when}.`);
  $('placeMeta').innerHTML = esc(parts.join(' ')) + (S.areaMeta.sample ? '' : ' <button class="linkish" type="button" id="refreshArea">Refresh</button>');
  const r = $('refreshArea');
  if (r) r.onclick = async () => {
    busy('Refreshing the buildings…');
    try {
      const raw = await loadArea(S.place.lat, S.place.lon, S.radius, true);
      S.area = parseOverpass(raw, S.place.lat, S.place.lon, S.radius);
      S.areaMeta.fetchedAt = raw.fetchedAt;
      scene.setArea(S.area, buildings(), S.boxes); renderPlaceMeta(); recompute(); busy('Buildings refreshed.', 'ok');
    } catch (e) { busy(e.message, 'err'); }
  };
  renderBuildingTable();
}

// A first spot so there is an answer straight away: a window on the wall of the nearest building
// that faces the equator, on the second floor.
function suggestSpot() {
  const bs = buildings().filter(b => b.area > 40 && b.height > 4);
  if (!bs.length) return { e: 0, n: 0, h: 1, normal: null, kind: 'ground' };
  const near = bs.map(b => { const c = centroid(b.outer); return { b, d: pointInRing([0, 0], b.outer) ? 0 : Math.hypot(c[0], c[1]) }; }).sort((a, b) => a.d - b.d)[0].b;
  const want = S.place.lat >= 0 ? -1 : 1; // facing south in the north, north in the south
  let best = null, score = -2;
  const r = near.outer;
  for (let i = 0; i < r.length; i++) {
    const [x0, y0] = r[i], [x1, y1] = r[(i + 1) % r.length], L = Math.hypot(x1 - x0, y1 - y0);
    if (L < 3) continue;
    const nx = (y1 - y0) / L, ny = -(x1 - x0) / L; // outward for a counter-clockwise ring
    const s = ny * want + Math.min(L, 20) / 200;
    if (s > score) { score = s; best = { e: (x0 + x1) / 2, n: (y0 + y1) / 2, normal: [nx, ny, 0] }; }
  }
  if (!best) return { e: 0, n: 0, h: 1, normal: null, kind: 'ground' };
  return { ...best, h: round1(Math.min(4.5, near.height - 1.2)), kind: 'window', on: near.id };
}

/* ---------- analysis ---------- */

let yearTimer;
function recompute({ year = true } = {}) {
  if (!S.area) return;
  S.obs = obstacles(buildings(), S.boxes);
  const place = S.place;
  S.times = sunTimes(S.date.y, S.date.m, S.date.d, place.lat, place.lon, place.tz);
  for (const k of ['A', 'B']) S.day[k] = S.spots[k] ? analyseDay(S.spots[k], S.date, place, S.obs, 2) : null;
  const { start, end } = dayBounds(S.date.y, S.date.m, S.date.d, place.tz);
  S.dayStart = start; S.dayEnd = end;
  const range = $('time');
  range.max = Math.round((end - start) / 60000) - 5;
  S.minutes = Math.min(S.minutes, +range.max);
  $('date').value = iso(S.date);
  document.querySelectorAll('.presets .chip').forEach(c => c.setAttribute('aria-pressed', String(c.dataset.date !== 'today' && c.dataset.date === iso(S.date).slice(5))));
  drawDiagram();
  renderAnswer();
  renderSpots();
  drawRibbon();
  updateTime();
  if (year) { clearTimeout(yearTimer); yearTimer = setTimeout(computeYear, 60); }
}

function computeYear() {
  for (const k of ['A', 'B']) S.year[k] = S.spots[k] ? analyseYear(S.spots[k], S.date.y, S.place, S.obs, 5) : null;
  renderYear();
}

function drawDiagram() {
  const { start, end } = { start: S.dayStart, end: S.dayEnd };
  const pl = S.place, path = [], hours = [];
  const pathFor = (y, m, d) => {
    const b = dayBounds(y, m, d, pl.tz), pts = [];
    for (let t = b.start; t <= b.end; t += 10 * 60000) {
      const p = sunPosition(t, pl.lat, pl.lon);
      if (p.altitude > -0.5) pts.push(sunVector(p));
    }
    return pts;
  };
  for (let t = start; t <= end; t += 6 * 60000) {
    const p = sunPosition(t, pl.lat, pl.lon);
    if (p.altitude > -0.5) path.push(sunVector(p));
  }
  for (let h = 0; h < 24; h++) {
    const t = zonedToUTC(S.date.y, S.date.m, S.date.d, h, 0, pl.tz);
    const p = sunPosition(t, pl.lat, pl.lon);
    if (p.altitude > 1.5) hours.push({ v: sunVector(p), label: h % 3 === 0 ? clock(t).replace(':00', '') : '' });
  }
  const refs = [pathFor(S.date.y, 6, 21), pathFor(S.date.y, 12, 21)];
  const o = S.spots.A || { e: 0, n: 0 };
  scene.setDiagram({ path, hours, refs, origin: o });
}

function spotWords(s, key, both) {
  if (both) return `spot ${key}`;
  if (s.kind === 'window') return `this ${compass(facing(s))}-facing window`;
  if (s.kind === 'roof') return 'this roof';
  return 'this spot';
}

function blockerPhrase(day, spot) {
  if (!day.mainBlocker) return '';
  const o = findBuilding(day.mainBlocker);
  let nm = nameOf(o);
  if (!nm && o) {
    const c = o.outer ? centroid(o.outer) : [o.e, o.n];
    nm = `the building to the ${compass(Math.atan2(c[0] - spot.e, c[1] - spot.n) / D)}`;
  }
  return nm;
}

function daySentence(k, both) {
  const day = S.day[k], s = S.spots[k], who = spotWords(s, k, both);
  const date = fmtDate(S.date);
  if (S.times.alwaysDown) return `On ${date}, the sun doesn’t rise here.`;
  if (day.lit === 0) {
    if (day.possible === 0) return `On ${date}, ${who} doesn’t get any sun: it faces ${compass(facing(s))}, and the sun stays behind it all day.`;
    const by = blockerPhrase(day, s);
    return `On ${date}, ${who} doesn’t get any sun.${by ? ` ${cap(by)} is in the way for most of the day.` : ''}`;
  }
  const span = clock5(day.first) === clock5(day.last) ? `around ${clock5(day.first)}` : day.intervals.length === 1 ? `from ${clock5(day.first)} to ${clock5(day.last)}` : `on and off between ${clock5(day.first)} and ${clock5(day.last)}`;
  let s1 = `On ${date}, ${who} gets ${dur(day.lit)} of sun, ${span}.`;
  const lost = day.possible - day.lit;
  if (lost >= 30) { const by = blockerPhrase(day, s); const gap = round5(day.possible) - round5(day.lit); if (by && gap > 0) s1 += ` ${cap(by)} blocks ${formatDuration(Math.min(gap, round5(Math.min(lost, day.mainBlockerMinutes))))} of it.`; }
  return s1;
}
const cap = s => s.charAt(0).toUpperCase() + s.slice(1);
const lowerFirst = s => s.charAt(0).toLowerCase() + s.slice(1);

function renderAnswer() {
  const both = !!(S.spots.A && S.spots.B);
  document.body.dataset.compare = both;
  const el = $('answer');
  const prev = el.textContent;
  if (!S.spots.A && !S.spots.B) { el.textContent = 'Choose a wall, roof or patch of ground in the view to see how much sun it gets.'; $('compare').hidden = true; return; }
  if (both) {
    const a = S.day.A, b = S.day.B, date = fmtDate(S.date);
    const amt = m => m ? `${dur(m)} of sun` : 'no sun';
    const ra = round5(a.lit), rb = round5(b.lit), diff = Math.abs(ra - rb);
    let t;
    if (diff === 0 && (a.lit > 0) === (b.lit > 0)) t = `On ${date}, spots A and B both get ${amt(a.lit)}.`;
    else t = `On ${date}, spot A gets ${amt(a.lit)} and spot B gets ${b.lit ? dur(b.lit) : 'none'}, so ${ra > rb || (ra === rb && a.lit > b.lit) ? 'A' : 'B'} gets ${diff ? formatDuration(diff) : 'a little'} more.`;
    el.textContent = t;
  } else el.textContent = daySentence(S.spots.A ? 'A' : 'B', false);
  if (el.textContent !== prev && !reduceMotion) { el.classList.remove('fresh'); void el.offsetWidth; el.classList.add('fresh'); }
  $('compare').hidden = false;
  for (const k of ['A', 'B']) {
    const d = S.day[k];
    const cell = key => $('compare').querySelector(`td.col${k}[data-k=${key}]`);
    cell('lit').textContent = d ? (d.lit ? dur(d.lit) : 'None') : '–';
    cell('first').textContent = d && d.first ? clock5(d.first) : '–';
    cell('last').textContent = d && d.last ? clock5(d.last) : '–';
    cell('possible').textContent = d ? dur(d.possible) : '–';
  }
  const tm = S.times;
  $('sunMeta').textContent = tm.alwaysUp ? 'The sun doesn’t set on this day.' : tm.alwaysDown ? 'The sun stays below the horizon all day.' :
    `Sunrise is at ${clock(tm.rise)} and sunset at ${clock(tm.set)}. At midday the sun is ${noonWords(tm.noonAltitude)}.`;
}

function placedHint(k, s) {
  if (s.kind === 'ground') return `Spot ${k} is now on the ground.`;
  const on = s.on ? nameOf(findBuilding(s.on)) : null;
  if (s.kind === 'roof') return `Spot ${k} is now on the roof${on ? ` of ${on}` : ''}, ${round1(s.h)} m up.`;
  const d = lowerFirst(spotDescription(s));
  return `Spot ${k} is now on ${/^[aeiou]/.test(d) ? 'an' : 'a'} ${d}, ${round1(s.h)} m up.`;
}

function spotDescription(s) {
  const on = s.on ? findBuilding(s.on) : null;
  const where = on ? (nameOf(on) ? ` on ${nameOf(on)}` : '') : '';
  if (s.kind === 'window') return `${cap(compass(facing(s)))}-facing window${where}`;
  if (s.kind === 'roof') return `Roof${where}`;
  return 'Ground';
}

function renderSpots() {
  $('spots').hidden = !(S.spots.A || S.spots.B);
  for (const k of ['A', 'B']) {
    const el = $('spot' + k), s = S.spots[k];
    if (!s) {
      el.innerHTML = k === 'B' && S.spots.A ? `<span class="dot b" aria-hidden="true">B</span><p class="sub">Add a second spot to compare two windows side by side.</p><div class="ctl"><button class="btn sm" type="button" data-addb>Add spot B</button></div>` : '';
      const add = el.querySelector('[data-addb]'); if (add) add.onclick = () => { setMode('B'); $('view').focus(); };
      continue;
    }
    el.innerHTML = `<span class="dot ${k.toLowerCase()}" aria-hidden="true">${k}</span>
      <div><p><span class="vh">Spot ${k}: </span>${esc(spotDescription(s))}</p><p class="sub">${round1(s.h)} m up</p></div>
      <span></span>
      <div class="ctl"><label>Height <input type="number" min="0" max="400" step="0.5" value="${round1(s.h)}" aria-label="Spot ${k} height in metres"> m</label>
      <button class="btn sm" type="button" data-move>Move</button><button class="btn sm" type="button" data-clear>Remove</button></div>`;
    const inp = el.querySelector('input');
    inp.onchange = () => { const v = parseFloat(inp.value); if (Number.isFinite(v) && v >= 0) { s.h = v; recompute(); writeUrl(); } };
    el.querySelector('[data-move]').onclick = () => { setMode(k); hint(`Choose a wall, roof or patch of ground to move spot ${k}.`); $('view').focus(); };
    el.querySelector('[data-clear]').onclick = () => { S.spots[k] = null; if (k === 'A' && S.spots.B) { S.spots.A = S.spots.B; S.spots.B = null; } recompute(); writeUrl(); };
  }
}

function renderYear() {
  const both = !!(S.spots.A && S.spots.B);
  if (!both) S.yearSpot = S.spots.A ? 'A' : 'B';
  $('yearPick').hidden = !both;
  $('yearPick').querySelectorAll('button').forEach(b => b.setAttribute('aria-checked', String(b.dataset.spot === S.yearSpot)));
  const y = S.year[S.yearSpot];
  $('yearBox').hidden = !y;
  if (!y) return;
  renderTable($('ygrid'), y, {
    caption: `Minutes of sun at spot ${S.yearSpot} in each hour on the 21st of each month, ${S.date.y}`,
    onCell: (m, h) => { S.date = { y: S.date.y, m: m + 1, d: 21 }; S.minutes = h * 60 + 30; recompute({ year: false }); writeUrl(); markGridNow(); },
  });
  markGridNow();
}
function markGridNow() {
  document.querySelectorAll('.ygrid td.now').forEach(td => td.classList.remove('now'));
  if (S.date.d !== 21) return;
  const h = Math.floor(minutesToClock(S.minutes) / 60);
  const td = document.querySelector(`.ygrid td[data-m="${S.date.m - 1}"][data-h="${h}"]`);
  if (td) td.classList.add('now');
}

/* ---------- time ---------- */

const instant = () => S.dayStart + S.minutes * 60000;
function minutesToClock(min) { const p = zonedParts(S.dayStart + min * 60000, S.place.tz); return p.hour * 60 + p.minute; }
function clockToMinutes(hhmm) {
  const [h, m] = hhmm.split(':').map(Number);
  const { start } = dayBounds(S.date.y, S.date.m, S.date.d, S.place.tz);
  return Math.max(0, Math.round((zonedToUTC(S.date.y, S.date.m, S.date.d, h, m, S.place.tz) - start) / 60000));
}

function updateTime() {
  if (!S.place || !S.dayStart) return;
  const t = instant(), pos = sunPosition(t, S.place.lat, S.place.lon), v = sunVector(pos);
  const r = $('time');
  r.value = S.minutes;
  $('scrub').querySelector('.track').style.setProperty('--p', S.minutes / r.max);
  const up = pos.altitude > 0;
  $('clock').textContent = clock(t);
  $('sunline').textContent = up ? `Sun ${sunWords(pos.altitude, pos.azimuth)}` : pos.altitude > -6 ? 'Twilight' : 'Night';
  r.setAttribute('aria-valuetext', `${clock(t)}, ${up ? `sun ${sunWords(pos.altitude, pos.azimuth)}` : pos.altitude > -6 ? 'twilight' : 'night'}`);
  scene.setSun(v, pos.altitude);
  const s = toENU(v), rays = {};
  for (const k of ['A', 'B']) if (S.spots[k]) rays[k] = pos.altitude > 0 ? lightAt(S.spots[k], s, S.obs) : { state: 'night' };
  scene.setSpots(S.spots, rays);
  describeScene(t, pos, rays);
  markGridNow();
  writeUrlSoon();
}

function describeScene(t, pos, rays) {
  const n = S.area.buildings.length, tall = buildings().slice().sort((a, b) => b.height - a.height)[0];
  const parts = [`${S.place.name}. ${n} buildings nearby${tall ? `; the tallest is ${nameOf(tall) || 'an unnamed building'}, about ${Math.round(tall.height)} metres tall` : ''}.`];
  if (S.boxes.length) { const tr = S.boxes.filter(b => b.kind === 'tree').length, bl = S.boxes.length - tr; parts.push(`You added ${[bl ? `${bl} building${bl > 1 ? 's' : ''}` : '', tr ? `${tr} tree${tr > 1 ? 's' : ''}` : ''].filter(Boolean).join(' and ')}.`); }
  parts.push(`${fmtDate(S.date)}, ${clock(t)}: ` + (pos.altitude > 0 ? `the sun is ${sunWords(pos.altitude, pos.azimuth)}, so shadows fall toward the ${compass(pos.azimuth + 180)} and are about ${shadowRatio(pos.altitude)} times as long as the buildings are tall.` : 'the sun is down.'));
  for (const k of ['A', 'B']) {
    const s = S.spots[k]; if (!s) continue;
    const r = rays[k] || {};
    const state = r.state === 'sun' ? 'is in the sun' : r.state === 'blocked' ? `is in the shadow of ${nameOf(r.by.ref) || 'a building'}` : r.state === 'behind' ? 'is in shade, because the sun is behind it' : 'is in the dark';
    parts.push(`Spot ${k}, ${lowerFirst(spotDescription(s))}, ${round1(s.h)} m up, ${state}.`);
  }
  const txt = parts.join(' ');
  $('sceneText').textContent = txt;
}
const shadowRatio = alt => { const r = 1 / Math.tan(Math.max(alt, 0.5) * D); return r > 20 ? 'more than 20' : r < 1 ? round1(r) : Math.round(r * 10) / 10; };

// The day ribbon: night, daylight without direct sun at spot A (and B), and direct sun.
function drawRibbon() {
  const c = $('ribbon'), dpr = Math.min(2, devicePixelRatio || 1);
  const w = c.clientWidth, h = c.clientHeight;
  if (!w) return;
  c.width = w * dpr; c.height = h * dpr;
  const g = c.getContext('2d'); g.scale(dpr, dpr);
  const css = getComputedStyle(document.documentElement);
  const col = { night: css.getPropertyValue('--night-cell').trim() || '#C9CED6', day: css.getPropertyValue('--shade-tint').trim(), sun: css.getPropertyValue('--sun').trim(), ink: css.getPropertyValue('--ink').trim() };
  const total = S.dayEnd - S.dayStart, X = t => (t - S.dayStart) / total * w;
  const lanes = ['A', 'B'].filter(k => S.day[k]);
  g.fillStyle = col.night; g.fillRect(0, 0, w, h);
  // daylight band from the sun's altitude
  const step = 5 * 60000;
  for (let t = S.dayStart; t < S.dayEnd; t += step) {
    const alt = sunPosition(t + step / 2, S.place.lat, S.place.lon).altitude;
    if (alt > 0) { g.fillStyle = col.day; g.fillRect(X(t), 0, X(t + step) - X(t) + 0.6, h); }
  }
  // a faint diagonal texture on the daylight band, so shade and sun differ without relying on colour
  const pc = document.createElement('canvas'); pc.width = pc.height = 6;
  const pg = pc.getContext('2d'); pg.strokeStyle = css.getPropertyValue('--hatch').trim(); pg.lineWidth = 1;
  pg.beginPath(); pg.moveTo(0, 6); pg.lineTo(6, 0); pg.moveTo(-1, 1); pg.lineTo(1, -1); pg.moveTo(5, 7); pg.lineTo(7, 5); pg.stroke();
  g.fillStyle = g.createPattern(pc, 'repeat');
  if (S.times && S.times.rise && S.times.set) g.fillRect(X(S.times.rise), 0, X(S.times.set) - X(S.times.rise), h);
  else if (S.times && S.times.alwaysUp) g.fillRect(0, 0, w, h);
  const laneH = lanes.length === 2 ? h / 2 : h;
  const pill = (x, y, ww, hh) => { const r = Math.min(hh / 2, ww / 2); g.beginPath(); g.roundRect ? g.roundRect(x, y, ww, hh, r) : g.rect(x, y, ww, hh); g.fill(); };
  lanes.forEach((k, i) => {
    g.fillStyle = col.sun;
    for (const [a, b] of S.day[k].intervals) pill(X(a), i * laneH + (lanes.length === 2 ? 2 : 4), Math.max(2, X(b) - X(a)), laneH - (lanes.length === 2 ? 3 : 8));
    if (lanes.length === 2) { g.fillStyle = col.ink; g.font = `600 10px ${getComputedStyle(document.body).fontFamily}`; g.textBaseline = 'middle'; g.fillText(k, 6, i * laneH + laneH / 2 + 0.5); }
  });
  // hour ticks
  const ticks = $('ticks'); ticks.innerHTML = '';
  const every = w < 460 ? 6 : 3; // fewer labels on a narrow bar, so they never run together
  for (let hh = 0; hh <= 24; hh += every) {
    if (hh === 0 || hh === 24) continue;
    const t = zonedToUTC(S.date.y, S.date.m, S.date.d, hh, 0, S.place.tz);
    const sp = document.createElement('span'); sp.style.left = (X(t) / w * 100) + '%'; sp.textContent = clock(t).replace(':00', '');
    ticks.appendChild(sp);
  }
}

/* ---------- picking and modes ---------- */

function setMode(m) {
  S.mode = m;
  $('modes').querySelectorAll('button').forEach(b => b.setAttribute('aria-checked', String(b.dataset.mode === m)));
  hint({ A: 'Choose a wall, roof or patch of ground for spot A.', B: 'Choose a wall, roof or patch of ground for spot B.', select: 'Choose a building to change its height.', box: 'Choose an open patch of ground to add a missing building.', tree: 'Choose an open patch of ground to add a tree.' }[m]);
}
function hint(t) { $('hint').textContent = t || ''; }

function onPick(hit) {
  if (!S.area || !hit) return;
  if (S.mode === 'A' || S.mode === 'B') {
    let spot;
    if (hit.kind === 'ground') spot = { e: hit.e, n: hit.n, h: 1, normal: null, kind: 'ground' };
    else {
      const nz = hit.normal ? hit.normal[2] : 1;
      if (nz > 0.7) spot = { e: hit.e, n: hit.n, h: hit.u, normal: null, kind: 'roof', on: hit.id };
      else {
        const L = Math.hypot(hit.normal[0], hit.normal[1]) || 1;
        let nrm = [hit.normal[0] / L, hit.normal[1] / L, 0];
        const o = findBuilding(hit.id);
        const ring = o && (o.outer || null);
        if (ring && pointInRing([hit.e + nrm[0] * 0.5, hit.n + nrm[1] * 0.5], ring)) nrm = [-nrm[0], -nrm[1], 0];
        spot = { e: hit.e, n: hit.n, h: round1(Math.max(0.5, hit.u)), normal: nrm, kind: 'window', on: hit.id };
      }
    }
    S.spots[S.mode] = spot;
    const k = S.mode;
    recompute(); writeUrl();
    hint(placedHint(k, spot));
    return;
  }
  if (S.mode === 'select') { select(hit.kind === 'ground' ? null : hit.id); return; }
  if (S.mode === 'box' || S.mode === 'tree') {
    if (hit.kind === 'ground') addBox(hit.e, hit.n, S.mode);
    else hint(`That’s ${nameOf(findBuilding(hit.id)) || 'a building'}. Choose open ground to add a ${S.mode === 'tree' ? 'tree' : 'building'}.`);
  }
}

async function addBox(e, n, kind) {
  const P = makeProjection(S.place.lat, S.place.lon), [lat, lon] = P.toLatLon(e, n);
  const b = kind === 'tree' ? { kind, w: 8, d: 8, h: 12, trunk: 2.5, rot: 0 } : { kind: 'box', w: 12, d: 10, h: 9, rot: 0 };
  Object.assign(b, { id: 'x' + Date.now().toString(36), lat, lon, e, n });
  S.boxes.push(b);
  await store.put('boxes', stripLocal(b));
  scene.setArea(S.area, buildings(), S.boxes);
  setMode('select'); select(b.id); recompute();
  hint(`${kind === 'tree' ? 'Tree' : 'Building'} added. You can change its size in the panel.`);
}
const stripLocal = b => { const { e, n, ...rest } = b; return rest; };

function select(id) {
  S.selected = id;
  scene.setSelected(id);
  renderEditor();
}

function renderEditor() {
  const box = $('editBox'), id = S.selected, o = id && findBuilding(id);
  if (!o) { box.hidden = true; return; }
  box.hidden = false;
  const f = $('editFields');
  if (o.w) {
    $('editTitle').textContent = o.kind === 'tree' ? 'Tree you added' : 'Building you added';
    $('editSource').textContent = o.kind === 'tree' ? 'Trees are drawn as simple blocks; the leafy part starts at the trunk height.' : 'A simple block standing in for a building that isn’t on the map.';
    f.innerHTML = `
      <label>Width (m)<input type="number" data-k="w" min="1" max="300" step="0.5" value="${o.w}"></label>
      <label>Depth (m)<input type="number" data-k="d" min="1" max="300" step="0.5" value="${o.d}"></label>
      <label>Height (m)<input type="number" data-k="h" min="1" max="500" step="0.5" value="${o.h}"></label>
      <label>Rotation (°)<input type="number" data-k="rot" min="-180" max="180" step="5" value="${o.rot}"></label>
      ${o.kind === 'tree' ? `<label>Trunk height (m)<input type="number" data-k="trunk" min="0" max="30" step="0.5" value="${o.trunk}"></label>` : ''}
      <label>Move east (m)<input type="number" data-k="e" step="1" value="${Math.round(o.e)}"></label>
      <label>Move north (m)<input type="number" data-k="n" step="1" value="${Math.round(o.n)}"></label>
      <div class="acts"><button class="btn" type="button" data-del>Delete</button></div>`;
    f.querySelectorAll('input').forEach(inp => inp.onchange = async () => {
      const v = parseFloat(inp.value); if (!Number.isFinite(v)) return;
      o[inp.dataset.k] = v;
      const P = makeProjection(S.place.lat, S.place.lon); [o.lat, o.lon] = P.toLatLon(o.e, o.n);
      await store.put('boxes', stripLocal(o));
      scene.setArea(S.area, buildings(), S.boxes); scene.setSelected(o.id); recompute();
    });
    f.querySelector('[data-del]').onclick = async () => {
      S.boxes = S.boxes.filter(b => b.id !== o.id); await store.del('boxes', o.id);
      select(null); scene.setArea(S.area, buildings(), S.boxes); recompute(); hint('Deleted.');
    };
    return;
  }
  $('editTitle').textContent = o.name || 'Unnamed building';
  const src = o.edited ? `You set this height. The map ${o.source === 'estimate' ? 'doesn’t list one; our estimate was' : 'says'} ${round1(o.osmHeight)} m.`
    : o.source === 'tag' ? 'Height from OpenStreetMap.' : o.source === 'levels' ? `Estimated from its ${o.detail.replace(/levels?/, w => w === 'levels' ? 'floors' : 'floor')}.` : `The map doesn’t list a height or floor count, so this is the ${o.detail.replace(/\ba ([aeiou])/i, 'an $1')}. Change it if you know better.`;
  $('editSource').textContent = src;
  f.innerHTML = `<label class="full">Height (m)<input type="number" id="hgt" min="1" max="900" step="0.5" value="${round1(o.height)}"></label>
    <div class="acts">${o.edited ? '<button class="btn" type="button" data-reset>Undo my change</button>' : ''}<a class="btn" href="https://www.openstreetmap.org/${o.osm}" target="_blank" rel="noopener">Open in OpenStreetMap</a></div>`;
  $('hgt').onchange = async () => {
    const v = parseFloat($('hgt').value); if (!Number.isFinite(v) || v <= 0) return;
    S.heights.set(o.id, v); await store.put('heights', { id: o.id, height: v, at: Date.now() });
    scene.setArea(S.area, buildings(), S.boxes); scene.setSelected(o.id); recompute(); renderEditor(); renderBuildingTable();
    hint(`Height set to ${round1(v)} m.`);
  };
  const rs = f.querySelector('[data-reset]');
  if (rs) rs.onclick = async () => { hint('Back to the original height.'); S.heights.delete(o.id); await store.del('heights', o.id); scene.setArea(S.area, buildings(), S.boxes); scene.setSelected(o.id); recompute(); renderEditor(); renderBuildingTable(); };
}

function renderBuildingTable() {
  const rows = buildings().map(b => ({ b, d: Math.hypot(...centroid(b.outer)) })).sort((a, b) => a.d - b.d);
  $('bldDetails').querySelector('summary').textContent = `Building heights (${rows.length})`;
  $('bldTable').innerHTML = `<thead><tr><th scope="col">Building</th><th scope="col">Height</th><th scope="col">From</th></tr></thead><tbody>` +
    rows.map(({ b }) => `<tr><td><button type="button" data-id="${b.id}">${esc(b.name || `Unnamed building (${Math.round(b.area)} m²)`)}</button></td><td>${round1(b.height)} m</td><td class="${b.source === 'estimate' && !b.edited ? 'est' : ''}">${b.edited ? 'You' : b.source === 'tag' ? 'The map' : b.source === 'levels' ? 'Floors' : 'Estimate'}</td></tr>`).join('') + '</tbody>';
  $('bldTable').onclick = e => { const btn = e.target.closest('button[data-id]'); if (!btn) return; setMode('select'); select(btn.dataset.id); $('editBox').scrollIntoView({ block: 'nearest', behavior: reduceMotion ? 'auto' : 'smooth' }); $('hgt') && $('hgt').focus(); };
}

/* ---------- URL ---------- */

const encSpot = s => s ? [s.e, s.n, s.h].map(round1).join(',') + (s.normal ? ',' + s.normal.slice(0, 2).map(x => x.toFixed(3)).join(',') : s.kind === 'roof' ? ',r' : '') + (s.on ? ',' + s.on : '') : null;
function decSpot(str) {
  if (!str) return null;
  const p = str.split(',');
  const [e, n, h] = p.slice(0, 3).map(Number);
  if (![e, n, h].every(Number.isFinite)) return null;
  let i = 3, s;
  if (p[3] === 'r') { s = { e, n, h, normal: null, kind: 'roof' }; i = 4; }
  else if (p.length >= 5 && Number.isFinite(+p[3]) && Number.isFinite(+p[4])) { s = { e, n, h, normal: [+p[3], +p[4], 0], kind: 'window' }; i = 5; }
  else s = { e, n, h, normal: null, kind: 'ground' };
  if (p[i]) s.on = p[i];
  return s;
}
let urlTimer;
const writeUrlSoon = () => { clearTimeout(urlTimer); urlTimer = setTimeout(writeUrl, 400); };
function writeUrl() {
  if (!S.place) return;
  const q = new URLSearchParams();
  q.set('place', S.place.name);
  q.set('lat', S.place.lat.toFixed(6)); q.set('lon', S.place.lon.toFixed(6));
  if (S.place.tz && !S.place.tzNote) q.set('tz', S.place.tz);
  if (S.areaMeta && S.areaMeta.sample) q.set('example', '1'); else q.set('r', S.radius);
  q.set('date', iso(S.date));
  const c = minutesToClock(S.minutes); q.set('time', `${String(Math.floor(c / 60)).padStart(2, '0')}:${String(c % 60).padStart(2, '0')}`);
  if (S.spots.A) q.set('a', encSpot(S.spots.A));
  if (S.spots.B) q.set('b', encSpot(S.spots.B));
  history.replaceState(null, '', '?' + q.toString().replace(/%2C/g, ','));
}

async function readUrl() {
  const q = new URLSearchParams(location.search);
  const date = parseISO(q.get('date')), time = q.get('time');
  const spots = (q.get('a') || q.get('b')) ? { A: decSpot(q.get('a')), B: decSpot(q.get('b')) } : null;
  if (q.get('example')) { await openExample({ spots, date, time }); return true; }
  const lat = parseFloat(q.get('lat')), lon = parseFloat(q.get('lon'));
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) return false;
  const r = parseInt(q.get('r'), 10); if ([150, 200, 275, 350].includes(r)) { S.radius = r; $('radius').value = r; }
  if (date) S.date = date;
  await openPlace({ name: q.get('place') || 'Dropped pin', unnamed: q.get('place') ? null : 'Pin', lat, lon, tz: q.get('tz') }, { spots, date, fromUrl: true });
  if (time && /^\d{1,2}:\d{2}$/.test(time) && S.dayStart) { S.minutes = clockToMinutes(time); updateTime(); drawRibbon(); }
  return true;
}

async function openExample({ spots, date, time } = {}) {
  busy('Opening the example…');
  try {
    const res = await fetch('sample/harvard-square.json');
    if (!res.ok) throw new Error('The example couldn’t be loaded. Try again in a moment.');
    const sample = await res.json();
    if (!date && !S.date) { S.date = { y: new Date().getFullYear(), m: 3, d: 20 }; S.minutes = 15 * 60; }
    if (date) S.date = date;
    await openPlace({ name: sample.name, lat: sample.lat, lon: sample.lon, tz: sample.tz, sample: { ...sample, fetchedAt: sample.osm_base } }, { spots, date, fromUrl: !!spots });
    if (time && /^\d{1,2}:\d{2}$/.test(time)) { S.minutes = clockToMinutes(time); updateTime(); drawRibbon(); }
    else if (!spots) { S.minutes = clockToMinutes('15:00'); updateTime(); }
    writeUrl();
  } catch (e) { busy(e.message, 'err'); }
}

/* ---------- search, location, pin ---------- */

let searchCtl;
$('searchForm').addEventListener('submit', async e => {
  e.preventDefault();
  const q = $('q').value.trim(); if (!q) return;
  searchCtl && searchCtl.abort(); searchCtl = new AbortController();
  const list = $('results');
  list.hidden = false; list.innerHTML = '<li class="empty" role="status">Searching…</li>';
  try {
    const rs = await geocode(q, searchCtl.signal);
    if (!rs.length) { list.innerHTML = '<li class="empty" role="status">Nothing found. Try a street address with the town, or drop a pin on the map.</li>'; return; }
    if (rs.length === 1 && /^-?\d/.test(q)) { openPlace(rs[0]); return; }
    list.innerHTML = rs.map((r, i) => `<li><button type="button" data-i="${i}">${esc(r.name)}</button></li>`).join('');
    list.onclick = ev => { const b = ev.target.closest('button[data-i]'); if (b) { const r = rs[+b.dataset.i]; $('q').value = r.name.split(',').slice(0, 2).join(','); openPlace({ ...r, name: r.name.split(',').slice(0, 3).join(',').trim() }); } };
    list.querySelector('button').focus();
  } catch (err) { if (err.name !== 'AbortError') list.innerHTML = `<li class="empty" role="status">${esc(err.message)}</li>`; }
});
$('results').addEventListener('keydown', e => {
  const items = [...$('results').querySelectorAll('button')], i = items.indexOf(document.activeElement);
  if (e.key === 'ArrowDown') { e.preventDefault(); (items[i + 1] || items[0]).focus(); }
  else if (e.key === 'ArrowUp') { e.preventDefault(); i <= 0 ? $('q').focus() : items[i - 1].focus(); }
  else if (e.key === 'Escape') { hideResults(); $('q').focus(); }
});
$('q').addEventListener('keydown', e => { if (e.key === 'ArrowDown' && !$('results').hidden) { e.preventDefault(); const b = $('results').querySelector('button'); b && b.focus(); } if (e.key === 'Escape') hideResults(); });
document.addEventListener('pointerdown', e => { if (!e.target.closest('.search')) hideResults(); });
function hideResults() { $('results').hidden = true; }

$('locBtn').onclick = async () => {
  busy('Finding your location…');
  try { const p = await deviceLocation(); busy(null); openPlace({ name: 'Your location', unnamed: 'Your location', lat: p.lat, lon: p.lon }); }
  catch (e) { busy(e.message, 'err'); }
};

let pm;
$('pinBtn').onclick = () => {
  const dlg = $('pinDlg');
  const c = S.place || { lat: 42.3601, lon: -71.0589 };
  if (!pm) pm = pinMap($('pinmap'), { lat: c.lat, lon: c.lon, z: S.place ? 17 : 13, onPin: p => { $('pinOk').disabled = false; $('pinState').textContent = 'Pin dropped. Choose Load this spot to continue, or tap elsewhere to move it.'; } });
  else pm.setCenter(c.lat, c.lon);
  dlg.showModal();
  $('pinmap').focus();
};
$('zin').onclick = () => pm.zoomIn(); $('zout').onclick = () => pm.zoomOut();
$('pinDlg').addEventListener('close', () => {
  if ($('pinDlg').returnValue === 'ok' && pm.pin) openPlace({ name: 'Dropped pin', unnamed: 'Pin', lat: pm.pin.lat, lon: pm.pin.lon });
});

$('exampleBtn').onclick = () => openExample();
document.querySelector('[data-act=example]').onclick = () => openExample();
document.querySelector('[data-act=focus-search]').onclick = () => $('q').focus();

/* ---------- controls ---------- */

$('modes').addEventListener('click', e => { const b = e.target.closest('button[data-mode]'); if (b) setMode(b.dataset.mode); });
$('modes').addEventListener('keydown', e => {
  const bs = [...$('modes').querySelectorAll('button')], i = bs.findIndex(b => b.dataset.mode === S.mode);
  const d = e.key === 'ArrowRight' || e.key === 'ArrowDown' ? 1 : e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? -1 : 0;
  if (!d) return; e.preventDefault();
  const nb = bs[(i + d + bs.length) % bs.length]; setMode(nb.dataset.mode); nb.focus();
});
// roving tabindex for the radio groups
const rove = grp => { const sync = () => grp.querySelectorAll('[role=radio]').forEach(b => b.tabIndex = b.getAttribute('aria-checked') === 'true' ? 0 : -1); new MutationObserver(sync).observe(grp, { attributes: true, subtree: true, attributeFilter: ['aria-checked'] }); sync(); };
rove($('modes')); rove($('yearPick'));
$('yearPick').addEventListener('click', e => { const b = e.target.closest('button'); if (b) { S.yearSpot = b.dataset.spot; renderYear(); } });
$('yearPick').addEventListener('keydown', e => { if (['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(e.key)) { e.preventDefault(); S.yearSpot = S.yearSpot === 'A' ? 'B' : 'A'; renderYear(); $('yearPick').querySelector(`[data-spot=${S.yearSpot}]`).focus(); } });

$('editClose').onclick = () => select(null);

document.querySelector('.viewacts').addEventListener('click', e => {
  const b = e.target.closest('[data-view]'); if (!b) return;
  if (b.dataset.view === 'reset') { const o = S.spots.A || { e: 0, n: 0 }; scene.frame(o.e, o.n); } else scene.view(b.dataset.view);
});

const range = $('time');
range.addEventListener('input', () => { S.minutes = +range.value; updateTime(); });
range.addEventListener('keydown', e => {
  let d = 0;
  if (e.key === 'ArrowRight' || e.key === 'ArrowUp') d = e.shiftKey ? 30 : 5;
  else if (e.key === 'ArrowLeft' || e.key === 'ArrowDown') d = e.shiftKey ? -30 : -5;
  else if (e.key === 'PageUp') d = 60; else if (e.key === 'PageDown') d = -60;
  else if (e.key === 'Home' && S.times && S.times.rise) { e.preventDefault(); S.minutes = Math.ceil((S.times.rise - S.dayStart) / 300000) * 5; updateTime(); return; }
  else if (e.key === 'End' && S.times && S.times.set) { e.preventDefault(); S.minutes = Math.floor((S.times.set - S.dayStart) / 300000) * 5; updateTime(); return; }
  else return;
  e.preventDefault();
  S.minutes = Math.max(0, Math.min(+range.max, S.minutes + d)); updateTime();
});

$('date').addEventListener('change', () => { const d = parseISO($('date').value); if (d && S.place) { S.date = d; recompute(); writeUrl(); } });
document.querySelector('.presets').addEventListener('click', e => {
  const b = e.target.closest('[data-date]'); if (!b || !S.place) return;
  if (b.dataset.date === 'today') { const p = zonedParts(Date.now(), S.place.tz); S.date = { y: p.year, m: p.month, d: p.day }; }
  else { const [m, d] = b.dataset.date.split('-').map(Number); S.date = { y: S.date.y, m, d }; }
  recompute(); writeUrl();
});

let playing = null;
$('play').onclick = () => {
  if (playing) { cancelAnimationFrame(playing); playing = null; $('play').setAttribute('aria-pressed', 'false'); $('play').setAttribute('aria-label', 'Play the day'); return; }
  if (!S.place) return;
  const rise = S.times.rise ? (S.times.rise - S.dayStart) / 60000 - 20 : 0, set = S.times.set ? (S.times.set - S.dayStart) / 60000 + 20 : +range.max;
  if (S.minutes >= set - 5 || S.minutes < rise) S.minutes = Math.max(0, rise);
  $('play').setAttribute('aria-pressed', 'true'); $('play').setAttribute('aria-label', 'Pause the day');
  let last = performance.now();
  const tick = now => {
    const dt = Math.min(100, now - last); last = now;
    S.minutes += dt / 1000 * (reduceMotion ? 30 : 60); // a day in about 12 minutes of sun-time per second
    if (S.minutes >= set) { S.minutes = set; updateTime(); $('play').click(); return; }
    updateTime();
    playing = requestAnimationFrame(tick);
  };
  playing = requestAnimationFrame(tick);
};

// Keyboard camera on the canvas.
$('view').addEventListener('keydown', e => {
  const k = e.key;
  if (k.startsWith('Arrow')) {
    e.preventDefault();
    const dx = k === 'ArrowLeft' ? -1 : k === 'ArrowRight' ? 1 : 0, dy = k === 'ArrowUp' ? 1 : k === 'ArrowDown' ? -1 : 0;
    if (e.shiftKey) scene.pan(dx, dy); else scene.orbit(-dx * 8 * D, -dy * 5 * D);
  } else if (k === '+' || k === '=') { e.preventDefault(); scene.dolly(0.85); }
  else if (k === '-' || k === '_') { e.preventDefault(); scene.dolly(1.18); }
  else if (k === 'Enter' || k === ' ') { e.preventDefault(); onPick(scene.pickNDC(0, 0)); }
});

$('radius').value = S.radius;
$('radius').onchange = () => { S.radius = +$('radius').value; store.pref.set('radius', S.radius); if (S.place && !S.areaMeta.sample) openPlace({ ...S.place }, { spots: S.spots, date: S.date, time: S.minutes }); };

/* ---------- export ---------- */

function download(canvas, name) {
  canvas.toBlob(b => {
    const a = document.createElement('a'); a.href = URL.createObjectURL(b); a.download = name;
    document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 4000);
  }, 'image/png');
}
const slug = s => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40);

$('saveView').onclick = () => {
  if (!S.place) return;
  const shot = scene.snapshot(1), k = shot.width / scene.canvas.clientWidth;
  const band = Math.round(64 * k), c = document.createElement('canvas');
  c.width = shot.width; c.height = shot.height + band;
  const g = c.getContext('2d'); g.drawImage(shot, 0, 0);
  const css = getComputedStyle(document.documentElement), font = getComputedStyle(document.body).fontFamily;
  g.fillStyle = css.getPropertyValue('--vellum'); g.fillRect(0, shot.height, c.width, band);
  g.fillStyle = css.getPropertyValue('--ink'); g.font = `600 ${15 * k}px ${font}`; g.textBaseline = 'alphabetic';
  g.fillText(`${S.place.name}, ${fmtDate(S.date, { day: 'numeric', month: 'long', year: 'numeric' })}, ${$('clock').textContent} ${zoneLabel(instant(), S.place.tz)}`, 16 * k, shot.height + 26 * k);
  g.fillStyle = css.getPropertyValue('--pencil'); g.font = `400 ${12 * k}px ${font}`;
  g.fillText(`${$('answer').textContent.slice(0, 160)}`, 16 * k, shot.height + 44 * k);
  g.fillText('Made with Daylight. Buildings © OpenStreetMap contributors (ODbL).', 16 * k, shot.height + 59 * k);
  download(c, `daylight-${slug(S.place.name)}-${iso(S.date)}.png`);
};

$('saveGrid').onclick = () => {
  const entries = ['A', 'B'].filter(k => S.year[k]).map(k => ({ label: `Spot ${k}: ${lowerFirst(spotDescription(S.spots[k]))}, ${round1(S.spots[k].h)} m up`, year: S.year[k] }));
  if (!entries.length) return;
  const css = getComputedStyle(document.documentElement);
  const light = !matchMedia('(prefers-color-scheme: dark)').matches;
  const c = gridCanvas(entries, {
    title: `Sun through ${S.date.y}: ${S.place.name}`,
    subtitle: `How much of each hour gets sun on the 21st of every month, on a clear day. Times in ${zoneName(S.place.tz)}.${entries.length === 1 ? ' ' + entries[0].label + '.' : ''}`,
    credit: 'Made with Daylight. Buildings © OpenStreetMap contributors (ODbL). Hills, clouds and unmapped trees aren’t included.',
    font: getComputedStyle(document.body).fontFamily,
    colours: light ? { hatch: 'rgba(61,67,115,.5)', paper: '#FFFFFF', ink: '#262A33', mute: '#5F6573', sun: '#F3B04B', shade: '#D5D8F0', night: '#F1F2F6' } : { hatch: 'rgba(230,232,255,.18)', paper: '#15172A', ink: '#ECEDF6', mute: '#A9ADC9', sun: '#F6BE5E', shade: '#3B4180', night: '#1F2240' },
  });
  download(c, `daylight-year-${slug(S.place.name)}-${S.date.y}.png`);
};

/* ---------- saved areas ---------- */

async function renderSaved() {
  const all = (await store.getAll('areas')).sort((a, b) => b.fetchedAt - a.fetchedAt);
  const ul = $('savedList');
  ul.innerHTML = all.length ? all.map(a => `<li><span>${esc(a.name || a.key)}<br><span class="meta">Saved ${new Date(a.fetchedAt).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' })}</span></span><span><button class="btn sm" type="button" data-open="${esc(a.key)}">Open</button> <button class="btn sm" type="button" data-del="${esc(a.key)}" aria-label="Delete ${esc(a.name || a.key)}">Delete</button></span></li>`).join('') : '<li class="meta">Nothing saved yet. Places you open will appear here.</li>';
  ul.onclick = async e => {
    const o = e.target.closest('[data-open]'), d = e.target.closest('[data-del]');
    if (o) { const a = all.find(x => x.key === o.dataset.open); S.radius = a.radius; $('radius').value = a.radius; openPlace({ name: a.name, lat: a.lat, lon: a.lon }); }
    if (d) { await store.del('areas', d.dataset.del); renderSaved(); }
  };
}

/* ---------- start ---------- */

addEventListener('resize', () => { if (S.place) drawRibbon(); });
// On phones the time bar sticks just under the place bar, which also sticks: keep its offset in step.
new ResizeObserver(([e]) => document.documentElement.style.setProperty('--stick', Math.round(e.target.getBoundingClientRect().height) + 'px')).observe(document.querySelector('.placebar'));
renderSaved();
readUrl().then(ok => { if (!ok) hint(''); });
window.__daylight = S; window.__scene = scene; // for tests and debugging
