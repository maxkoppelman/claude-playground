// Solar position and local time.
// Position: Meeus, Astronomical Algorithms ch. 25 (the NOAA solar calculator's method), with
// sidereal time from ch. 12, nutation in right ascension, parallax and atmospheric refraction.
// Accurate to about 0.01° between 1950 and 2050. Tests compare it with USNO and NREL SPA values.
// Time: places have their own IANA time zone; all conversions go through Intl so daylight saving
// follows the real rules for that zone, not the device's.

const D = Math.PI / 180;
const norm360 = x => ((x % 360) + 360) % 360;

export const julianDay = ms => ms / 86400000 + 2440587.5;

// Apparent right ascension and declination (degrees) for a Julian day.
export function sunEquatorial(jd) {
  const T = (jd - 2451545) / 36525;
  const L0 = norm360(280.46646 + T * (36000.76983 + T * 0.0003032));
  const M = 357.52911 + T * (35999.05029 - 0.0001537 * T);
  const C = Math.sin(M * D) * (1.914602 - T * (0.004817 + 0.000014 * T))
    + Math.sin(2 * M * D) * (0.019993 - 0.000101 * T) + Math.sin(3 * M * D) * 0.000289;
  const omega = 125.04 - 1934.136 * T;
  const lambda = L0 + C - 0.00569 - 0.00478 * Math.sin(omega * D);
  const eps0 = 23 + (26 + (21.448 - T * (46.815 + T * (0.00059 - T * 0.001813))) / 60) / 60;
  const eps = eps0 + 0.00256 * Math.cos(omega * D);
  const ra = norm360(Math.atan2(Math.cos(eps * D) * Math.sin(lambda * D), Math.cos(lambda * D)) / D);
  const dec = Math.asin(Math.sin(eps * D) * Math.sin(lambda * D)) / D;
  return { ra, dec, eps, omega, T };
}

// Refraction (degrees) for a geometric altitude, Sæmundsson's formula scaled for pressure (hPa) and temperature (°C).
export function refraction(alt, pressure = 1010, temp = 10) {
  if (alt < -1.5) return 0;
  const R = 1.02 / Math.tan((alt + 10.3 / (alt + 5.11)) * D) / 60;
  return Math.max(0, R * (pressure / 1010) * (283 / (273 + temp)));
}

// Sun position for a UTC instant (ms) at lat/lon (degrees, east positive).
// Returns azimuth from true north, clockwise; altitude is apparent (refracted) unless opts.refract === false.
export function sunPosition(ms, lat, lon, opts = {}) {
  const jd = julianDay(ms);
  const { ra, dec, eps, omega, T } = sunEquatorial(jd);
  const dPsi = -17.2 / 3600 * Math.sin(omega * D);
  const gmst = norm360(280.46061837 + 360.98564736629 * (jd - 2451545) + T * T * (0.000387933 - T / 38710000));
  const gast = gmst + dPsi * Math.cos(eps * D);
  const H = (gast + lon - ra) * D;
  const phi = lat * D, d = dec * D;
  let alt = Math.asin(Math.sin(phi) * Math.sin(d) + Math.cos(phi) * Math.cos(d) * Math.cos(H)) / D;
  alt -= 0.00244 * Math.cos(alt * D); // horizontal parallax of the Sun, 8.79″
  const az = norm360(Math.atan2(Math.sin(H), Math.cos(H) * Math.sin(phi) - Math.tan(d) * Math.cos(phi)) / D + 180);
  const geometric = alt;
  if (opts.refract !== false) alt += refraction(alt, opts.pressure, opts.temp);
  return { altitude: alt, azimuth: az, geometric, declination: dec, hourAngle: norm360(H / D + 180) - 180 };
}

// Unit vector toward the sun in scene coordinates: x east, y up, z south.
export function sunVector(pos) {
  const a = pos.altitude * D, z = pos.azimuth * D;
  return { x: Math.cos(a) * Math.sin(z), y: Math.sin(a), z: -Math.cos(a) * Math.cos(z) };
}

/* ---------- Time zones ---------- */

const fmtCache = new Map();
function fmt(tz) {
  let f = fmtCache.get(tz);
  if (!f) {
    f = new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric' });
    fmtCache.set(tz, f);
  }
  return f;
}

export function validZone(tz) {
  try { fmt(tz); return true; } catch { return false; }
}

// Wall-clock parts of an instant in a zone.
export function zonedParts(ms, tz) {
  const p = {};
  for (const { type, value } of fmt(tz).formatToParts(new Date(ms))) p[type] = +value;
  return { year: p.year, month: p.month, day: p.day, hour: p.hour % 24, minute: p.minute, second: p.second };
}

// UTC offset of a zone at an instant, in minutes (east positive).
export function zoneOffset(ms, tz) {
  const p = zonedParts(ms, tz);
  const asUTC = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
  return Math.round((asUTC - Math.floor(ms / 1000) * 1000) / 60000);
}

// The instant at which a wall-clock time occurs in a zone. In the spring-forward gap the clock time
// does not exist; we return the instant one offset-step later (as a clock would read it).
// In the autumn overlap we return the first (daylight) occurrence.
export function zonedToUTC(y, mo, d, h, mi, tz) {
  const guess = Date.UTC(y, mo - 1, d, h, mi);
  // Try the offsets in force a day either side; keep the candidates whose wall clock matches.
  const offs = [...new Set([zoneOffset(guess - 86400000, tz), zoneOffset(guess, tz), zoneOffset(guess + 86400000, tz)])];
  const valid = offs.map(o => guess - o * 60000).filter(t => zoneOffset(t, tz) === Math.round((guess - t) / 60000));
  if (valid.length) return Math.min(...valid);
  return guess - Math.min(...offs) * 60000; // in the gap: read with the earlier (standard) offset
}

// Midnight-to-midnight bounds of a local calendar day (handles 23 and 25 hour days).
export function dayBounds(y, mo, d, tz) {
  const start = zonedToUTC(y, mo, d, 0, 0, tz);
  const next = new Date(Date.UTC(y, mo - 1, d + 1));
  const end = zonedToUTC(next.getUTCFullYear(), next.getUTCMonth() + 1, next.getUTCDate(), 0, 0, tz);
  return { start, end };
}

/* ---------- Rise, set, transit ---------- */

const RISE_ALT = -0.8333; // geometric altitude of the upper limb at the horizon with standard refraction

function crossing(f, a, b, target) {
  let fa = f(a) - target;
  for (let i = 0; i < 40; i++) {
    const m = (a + b) / 2, fm = f(m) - target;
    if ((fm < 0) === (fa < 0)) { a = m; fa = fm; } else b = m;
  }
  return (a + b) / 2;
}

// Sunrise, sunset and solar noon on a local calendar day. Missing values mean polar day or night.
export function sunTimes(y, mo, d, lat, lon, tz) {
  const { start, end } = dayBounds(y, mo, d, tz);
  const g = t => sunPosition(t, lat, lon, { refract: false }).geometric;
  const step = 10 * 60000;
  let rise = null, set = null, noon = null, best = -91;
  let prev = g(start);
  for (let t = start; t < end; t += step) {
    const t2 = Math.min(t + step, end), v = g(t2);
    if (prev < RISE_ALT && v >= RISE_ALT && rise == null) rise = crossing(g, t, t2, RISE_ALT);
    if (prev >= RISE_ALT && v < RISE_ALT) set = crossing(g, t, t2, RISE_ALT);
    if (v > best) { best = v; noon = t2; }
    prev = v;
  }
  // refine noon with a golden-section search on altitude
  if (noon != null) {
    let a = noon - step, b = noon + step;
    for (let i = 0; i < 40; i++) {
      const m1 = a + (b - a) * 0.382, m2 = a + (b - a) * 0.618;
      if (g(m1) < g(m2)) a = m1; else b = m2;
    }
    noon = (a + b) / 2;
  }
  const alwaysUp = rise == null && set == null && g(start) > RISE_ALT;
  return { rise, set, noon, start, end, alwaysUp, alwaysDown: rise == null && set == null && !alwaysUp, noonAltitude: noon ? sunPosition(noon, lat, lon).altitude : null };
}

/* ---------- Formatting ---------- */

export function formatClock(ms, tz, opts = {}) {
  return new Intl.DateTimeFormat(undefined, { timeZone: tz, hour: 'numeric', minute: '2-digit', ...opts }).format(new Date(ms));
}

export function zoneLabel(ms, tz) {
  try {
    const p = new Intl.DateTimeFormat('en-US', { timeZone: tz, timeZoneName: 'short' }).formatToParts(new Date(ms));
    return (p.find(x => x.type === 'timeZoneName') || {}).value || tz;
  } catch { return tz; }
}

// Approximate zone when nothing better is known: a fixed offset from longitude, as an Etc/GMT zone.
export function zoneFromLongitude(lon) {
  const h = Math.round(lon / 15);
  if (h === 0) return 'Etc/GMT';
  return 'Etc/GMT' + (h > 0 ? '-' : '+') + Math.abs(h); // Etc zones have inverted signs
}
