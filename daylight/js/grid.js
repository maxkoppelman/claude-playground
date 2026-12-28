// The month-by-hour year grid: an HTML table for reading, and a canvas for export.

const MONTHS = Array.from({ length: 12 }, (_, i) => new Intl.DateTimeFormat(undefined, { month: 'short', timeZone: 'UTC' }).format(Date.UTC(2026, i, 15)));
const hourLong = h => new Intl.DateTimeFormat(undefined, { hour: 'numeric', timeZone: 'UTC' }).format(Date.UTC(2026, 0, 1, h));
const hourLabel = h => new Intl.DateTimeFormat(undefined, { hour: 'numeric', timeZone: 'UTC' }).format(Date.UTC(2026, 0, 1, h)).replace(/\s?([AP])\.?M\.?/i, (m, x) => x.toLowerCase());

// Same wording as the rest of the app: "6 h 20 min", to the nearest 5 minutes.
const duration = t => { const r = Math.round(t / 5) * 5, h = Math.floor(r / 60), m = r % 60; return t > 0 && t < 5 ? '< 5 min' : !h ? `${m} min` : !m ? `${h} h` : `${h} h ${m} min`; };

export function hourSpan(year) {
  let lo = 23, hi = 0;
  year.sky.forEach(r => r.forEach((v, h) => { if (v > 0) { lo = Math.min(lo, h); hi = Math.max(hi, h); } }));
  return lo > hi ? [6, 18] : [lo, hi];
}

// Colour for a cell: night is empty, shade is lavender, sun is honey, and part-sun hours blend between.
export function cellColour(lit, sky, css) {
  if (!sky) return null;
  const f = Math.min(1, lit / Math.max(1, sky));
  return `color-mix(in oklab, ${css.sun} ${Math.round(f * 100)}%, ${css.shade})`;
}

export function renderTable(table, year, { caption, onCell } = {}) {
  const [lo, hi] = hourSpan(year);
  const css = { sun: 'var(--sun)', shade: 'var(--shade-tint)' };
  const head = ['<thead><tr><th scope="col"><span class="vh">Month</span></th>'];
  for (let h = lo; h <= hi; h++) head.push(`<th scope="col">${h % 3 === 0 ? hourLabel(h) : `<span class="vh">${hourLabel(h)}</span>`}</th>`);
  head.push('<th scope="col" class="tot">Daily</th></tr></thead>');
  const body = ['<tbody>'];
  year.grid.forEach((row, m) => {
    body.push(`<tr><th scope="row">${MONTHS[m]}</th>`);
    for (let h = lo; h <= hi; h++) {
      const sky = year.sky[m][h], lit = row[h], bg = cellColour(lit, sky, css);
      const txt = sky ? (lit ? `${lit} minutes of sun` : 'shade') : 'night';
      const cls = !sky ? 'night' : lit === 0 ? 'shade' : '';
      body.push(`<td${cls ? ` class="${cls}"` : ''}${bg && lit ? ` style="background:${bg}"` : ''} data-m="${m}" data-h="${h}" tabindex="-1"><span class="vh">${MONTHS[m]}, ${hourLong(h)}: ${txt}</span></td>`);
    }
    const t = year.totals[m];
    body.push(`<td class="tot">${duration(t)}</td></tr>`);
  });
  body.push('</tbody>');
  table.innerHTML = (caption ? `<caption class="vh">${caption}</caption>` : '') + head.join('') + body.join('');
  const cells = [...table.querySelectorAll('td[data-m]')];
  const at = (m, h) => table.querySelector(`td[data-m="${m}"][data-h="${h}"]`);
  const first = at(5, Math.round((lo + hi) / 2)) || cells[0];
  if (first) first.tabIndex = 0;
  table.onkeydown = e => {
    const td = e.target.closest('td[data-m]'); if (!td) return;
    let m = +td.dataset.m, h = +td.dataset.h;
    const k = e.key;
    if (k === 'ArrowUp') m--; else if (k === 'ArrowDown') m++; else if (k === 'ArrowLeft') h--; else if (k === 'ArrowRight') h++;
    else if (k === 'Home') h = lo; else if (k === 'End') h = hi;
    else if ((k === 'Enter' || k === ' ') && onCell) { e.preventDefault(); onCell(m, h); return; }
    else return;
    e.preventDefault();
    const n = at(Math.max(0, Math.min(11, m)), Math.max(lo, Math.min(hi, h)));
    if (n) { cells.forEach(c => c.tabIndex = -1); n.tabIndex = 0; n.focus(); }
  };
  if (onCell) table.onclick = e => { const td = e.target.closest('td[data-m]'); if (td) { cells.forEach(c => c.tabIndex = -1); td.tabIndex = 0; onCell(+td.dataset.m, +td.dataset.h); } };
}

// Draw one or two year grids side by side to a canvas, with title and attribution.
export function gridCanvas(entries, { title, subtitle, credit, font, colours }) {
  const scale = 2, cw = 26, ch = 22, left = 46, top = 96, gap = 40;
  const spans = entries.map(e => hourSpan(e.year));
  const lo = Math.min(...spans.map(s => s[0])), hi = Math.max(...spans.map(s => s[1]));
  const cols = hi - lo + 1, gw = left + cols * cw;
  const W = 32 * 2 + entries.length * gw + (entries.length - 1) * gap, H = top + 12 * ch + 86;
  const c = document.createElement('canvas'); c.width = W * scale; c.height = H * scale;
  const g = c.getContext('2d'); g.scale(scale, scale);
  g.fillStyle = colours.paper; g.fillRect(0, 0, W, H);
  g.fillStyle = colours.ink; g.font = `600 20px ${font}`; g.textBaseline = 'alphabetic'; g.fillText(title, 32, 40);
  g.fillStyle = colours.mute; g.font = `400 13px ${font}`; g.fillText(subtitle, 32, 62);
  entries.forEach((e, k) => {
    const x0 = 32 + k * (gw + gap);
    if (entries.length > 1) { g.fillStyle = colours.ink; g.font = `600 13px ${font}`; g.fillText(e.label, x0, top - 22); }
    g.font = `400 11px ${font}`; g.fillStyle = colours.mute; g.textAlign = 'center';
    for (let h = lo; h <= hi; h++) if (h % 3 === 0) g.fillText(hourLabel(h), x0 + left + (h - lo) * cw + cw / 2, top - 6);
    g.textAlign = 'left';
    for (let m = 0; m < 12; m++) {
      g.fillStyle = colours.mute; g.fillText(MONTHS[m], x0, top + m * ch + 15);
      for (let h = lo; h <= hi; h++) {
        const sky = e.year.sky[m][h], lit = e.year.grid[m][h];
        const x = x0 + left + (h - lo) * cw, y = top + m * ch;
        if (!sky) { g.fillStyle = colours.night; } else {
          const f = Math.min(1, lit / Math.max(1, sky));
          g.fillStyle = mix(colours.shade, colours.sun, f);
        }
        rr(g, x + 1.5, y + 1.5, cw - 3, ch - 3, 4);
        if (sky && !lit) hatch(g, x + 1.5, y + 1.5, cw - 3, ch - 3, colours.hatch);
      }
    }
  });
  // legend
  const ly = top + 12 * ch + 26;
  const sw = (x, col, label, h) => { g.fillStyle = col; rr(g, x, ly - 11, 14, 14, 4); if (h) hatch(g, x, ly - 11, 14, 14, colours.hatch); g.fillStyle = colours.mute; g.font = `400 12px ${font}`; g.fillText(label, x + 20, ly); return x + 20 + g.measureText(label).width + 30; };
  let lx = sw(32, colours.sun, 'Sun all hour');
  lx = sw(lx, mix(colours.shade, colours.sun, 0.5), 'Some sun');
  lx = sw(lx, colours.shade, 'Shade', true);
  sw(lx, colours.night, 'Night');
  g.fillStyle = colours.mute; g.font = `400 11px ${font}`; g.fillText(credit, 32, H - 18);
  return c;
}

function rr(g, x, y, w, h, r) { g.beginPath(); if (g.roundRect) g.roundRect(x, y, w, h, r); else g.rect(x, y, w, h); g.fill(); }

function hatch(g, x, y, w, h, col) {
  g.save(); g.beginPath(); if (g.roundRect) g.roundRect(x, y, w, h, 4); else g.rect(x, y, w, h); g.clip();
  g.strokeStyle = col; g.lineWidth = 1;
  for (let d = -h; d < w; d += 5) { g.beginPath(); g.moveTo(x + d, y + h); g.lineTo(x + d + h, y); g.stroke(); }
  g.restore();
}

function mix(a, b, t) {
  const p = s => [1, 3, 5].map(i => parseInt(s.slice(i, i + 2), 16));
  const A = p(a), B = p(b);
  return '#' + A.map((v, i) => Math.round(v + (B[i] - v) * t).toString(16).padStart(2, '0')).join('');
}
