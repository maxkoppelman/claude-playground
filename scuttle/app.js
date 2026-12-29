(() => {
'use strict';
const $ = id => document.getElementById(id);
const TAU = Math.PI * 2;
const clamp = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v));
const pad = n => String(n).padStart(2, '0');
const reduceMQ = matchMedia('(prefers-reduced-motion: reduce)');
const reduced = () => reduceMQ.matches;

/* ---------- The ship ---------- */
// Sections clear in this order. Each pod is [x, y, launch dx, launch dy] on the plan view.
const SECTIONS = [
  { id: 'reactor', name: 'Reactor bay', crew: 22, pods: [[56, 88, -10, 34]] },
  { id: 'eng', name: 'Engineering', crew: 82, pods: [[78, 41, -8, -36], [106, 41, 8, -38], [92, 83, 0, 38]] },
  { id: 'hangar', name: 'Hangar deck', crew: 58, pods: [[142, 33, 0, -30], [142, 91, 0, 30]] },
  { id: 'ring', name: 'Habitat ring', crew: 236, pods: [[231, 26, 16, -26], [189, 26, -16, -26], [231, 98, 16, 26], [189, 98, -16, 26], [251, 74, 30, 10]] },
  { id: 'bridge', name: 'Bridge', crew: 14, pods: [[280, 45, 14, -32]] }
];
const TOTAL = SECTIONS.reduce((a, s) => a + s.crew, 0);
const POD_COUNT = SECTIONS.reduce((a, s) => a + s.pods.length, 0);
const RECALL_CLOSE = 10;      // seconds before breach at which recall stops working
const MAX_ATTEMPTS = 3;
const FUSES = [30, 60, 120, 300];
const SPOKEN = { 30: 'Thirty seconds', 60: 'One minute', 120: 'Two minutes', 300: 'Five minutes' };
const ORDER = ['standby', 'auth', 'keys', 'fuse', 'interlocks', 'countdown'];
const STATUS = { standby: 'Standing by', auth: 'Armed, awaiting authorization', keys: 'Authorized', fuse: 'Keys turned', interlocks: 'Fuse set', countdown: 'Countdown running', recalled: 'Recalled', destroyed: 'Destroyed' };
const LIGHT = { standby: 'base', auth: 'amber', keys: 'amber', fuse: 'amber', interlocks: 'amber', countdown: 'red', recalled: 'amber', destroyed: 'void' };
const DECK = { standby: 'deck-standby', auth: 'deck-auth', keys: 'deck-keys', fuse: 'deck-fuse', interlocks: 'deck-interlocks', countdown: 'deck-countdown', recalled: 'deck-end', destroyed: 'deck-end' };
const PANES = [...new Set(Object.values(DECK)), 'tab-helm', 'tab-eng', 'tab-ops'];
const OFFICER = { co: 'Commanding officer', xo: 'Executive officer', ce: 'Chief engineer' };
const ROD = ['A', 'B', 'C', 'D'];
// Things the ship does on its own during the countdown, by fraction of the fuse burned.
const EVENTS = [
  [.10, 'Reactor bay sealed. Nobody goes back in.'],
  [.20, 'Bulkheads sealed aft of frame 40.'],
  [.32, 'Fuel feed valves locked open.'],
  [.44, 'Spin gravity released on the habitat ring.'],
  [.56, 'Coolant reserve vented to space.'],
  [.68, 'Containment field below 25 percent.', 'crit'],
  [.80, 'Hull stress sensors offline.'],
  [.92, 'Core temperature beyond instrument range.', 'crit']
];
// The ship you are running while all this happens.
const SYS = [
  { id: 'life', name: 'Life support' }, { id: 'eng', name: 'Engines' }, { id: 'rails', name: 'Pod launch rails' },
  { id: 'comp', name: 'Computer core' }, { id: 'comms', name: 'Comms' }, { id: 'sens', name: 'Sensors' }
];
const POWER = 10, SYS_MAX = 4;     // units of reactor power, and the most one system can take
const SAFE_KM = 50, TUG_KM = 25;   // blast radius, and how far out the tugs can recover a pod
const ACC_MAX = 12;                // m/s^2 with engines at full power and full throttle
const TURN_RATE = 14;              // degrees a second
const CREW_RATE = 4.5;             // crew a second through the pods, per unit on the launch rails
const AIR_PER_UNIT = 140;          // crew one unit of life support can carry
const PURGE_SECS = 18;             // core purge time at full computer power
const VOICE_MARKS = { 240: 'Four minutes', 180: 'Three minutes', 120: 'Two minutes', 90: 'Ninety seconds', 60: 'One minute to core breach', 45: 'Forty-five seconds', 30: 'Thirty seconds', 20: 'Twenty seconds', 15: 'Recall closes in five seconds' };
const NUMERALS = ['', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten'];

/* ---------- Preferences (one viewer's conveniences only) ---------- */
const prefs = { sound: true, voice: true, dur: 60, audible: true, base: 'night' };
function loadPrefs(extra) {
  try { Object.assign(prefs, JSON.parse(localStorage.getItem('scuttle.prefs') || '{}')); } catch (e) {}
  if (extra && extra.prefs) Object.assign(prefs, extra.prefs);
  if (!FUSES.includes(prefs.dur)) prefs.dur = 60;
  if (prefs.base !== 'day') prefs.base = 'night';
}
function savePrefs() { try { localStorage.setItem('scuttle.prefs', JSON.stringify(prefs)); } catch (e) {} }

/* ---------- Sound: everything is synthesised, nothing is loaded ---------- */
const Snd = {
  ctx: null, on: true,
  ensure() {
    if (this.ctx) { if (this.ctx.state !== 'running') this.ctx.resume().catch(() => {}); return; }
    try {
      const AC = window.AudioContext || window.webkitAudioContext; if (!AC) return;
      const c = this.ctx = new AC();
      this.master = c.createGain(); this.master.gain.value = this.on ? .8 : 0;
      const comp = c.createDynamicsCompressor(); this.master.connect(comp); comp.connect(c.destination);
      const len = c.sampleRate * 2; this.nbuf = c.createBuffer(1, len, c.sampleRate);
      const d = this.nbuf.getChannelData(0); for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
      this.humGain = c.createGain(); this.humGain.gain.value = 0; this.humGain.connect(this.master);
      this.hum1 = c.createOscillator(); this.hum1.type = 'sine'; this.hum1.frequency.value = 52;
      this.hum2 = c.createOscillator(); this.hum2.type = 'triangle'; this.hum2.frequency.value = 104.6;
      const g2 = c.createGain(); g2.gain.value = .35;
      this.hum1.connect(this.humGain); this.hum2.connect(g2); g2.connect(this.humGain);
      this.hum1.start(); this.hum2.start();
    } catch (e) { this.ctx = null; }
  },
  setOn(v) { this.on = v; if (this.ctx) this.master.gain.setTargetAtTime(v ? .8 : 0, this.ctx.currentTime, .04); },
  setHum(s, live) {
    if (!this.ctx) return; const t = this.ctx.currentTime;
    this.humGain.gain.setTargetAtTime(live ? .035 + .09 * s : 0, t, .25);
    const f = 50 + 70 * s * s; this.hum1.frequency.setTargetAtTime(f, t, .3); this.hum2.frequency.setTargetAtTime(f * 2.012, t, .3);
  },
  tone(f, d, o = {}) {
    if (!this.ctx || !this.on || this.ctx.state !== 'running') return;
    const c = this.ctx, t = c.currentTime + (o.at || 0), os = c.createOscillator(), g = c.createGain();
    os.type = o.type || 'sine'; os.frequency.setValueAtTime(f, t);
    if (o.to) os.frequency.exponentialRampToValueAtTime(o.to, t + d);
    g.gain.setValueAtTime(.0001, t); g.gain.exponentialRampToValueAtTime(o.gain ?? .15, t + Math.min(o.attack || .008, d * .9));
    g.gain.exponentialRampToValueAtTime(.0001, t + d);
    let node = os;
    if (o.lp) { const fl = c.createBiquadFilter(); fl.type = 'lowpass'; fl.frequency.value = o.lp; os.connect(fl); node = fl; }
    node.connect(g); g.connect(this.master); os.start(t); os.stop(t + d + .05);
  },
  noise(d, o = {}) {
    if (!this.ctx || !this.on || this.ctx.state !== 'running') return;
    const c = this.ctx, t = c.currentTime + (o.at || 0), src = c.createBufferSource(), fl = c.createBiquadFilter(), g = c.createGain();
    src.buffer = this.nbuf; src.loop = true;
    fl.type = o.type || 'lowpass'; fl.frequency.setValueAtTime(o.f || 800, t); fl.Q.value = o.q || .7;
    if (o.to) fl.frequency.exponentialRampToValueAtTime(o.to, t + d);
    g.gain.setValueAtTime(.0001, t); g.gain.exponentialRampToValueAtTime(o.gain ?? .2, t + (o.attack || .01));
    g.gain.exponentialRampToValueAtTime(.0001, t + d);
    src.connect(fl); fl.connect(g); g.connect(this.master); src.start(t, Math.random()); src.stop(t + d + .05);
  },
  key() { this.tone(1180, .045, { type: 'square', gain: .035, lp: 3000 }); },
  ok() { this.tone(660, .12, { gain: .12 }); this.tone(990, .24, { gain: .12, at: .1 }); },
  err() { this.tone(140, .26, { type: 'sawtooth', gain: .12, lp: 900 }); },
  thunk() { this.noise(.14, { f: 500, to: 90, gain: .4 }); this.tone(88, .18, { gain: .3, to: 50 }); },
  servo() { this.tone(180, .4, { type: 'sawtooth', gain: .05, to: 420, lp: 1400 }); },
  tear() { this.noise(.22, { type: 'highpass', f: 1800, to: 5200, gain: .12 }); },
  powerDown() { this.tone(420, 1.3, { gain: .16, to: 48 }); this.noise(1.2, { f: 2400, to: 120, gain: .1 }); },
  powerUp() { this.tone(60, 1.1, { gain: .14, to: 440, attack: .5 }); },
  charge(d) { this.tone(120, d, { type: 'sawtooth', gain: .06, to: 560, lp: 1300, attack: d * .7 }); },
  klaxon() { this.tone(392, .62, { type: 'sawtooth', gain: .13, to: 640, lp: 1700, attack: .04 }); this.tone(196, .62, { type: 'square', gain: .05, to: 320, lp: 900, attack: .04 }); },
  tick(sec) {
    if (sec <= 10) { this.tone(1560, .07, { type: 'square', gain: .09, lp: 4000 }); if (sec <= 5) this.tone(1560, .07, { type: 'square', gain: .09, lp: 4000, at: .5 }); }
    else this.tone(980, .04, { type: 'square', gain: .04, lp: 3000 });
  },
  softTick() { this.tone(620, .03, { gain: .03 }); },
  pod() { this.noise(.7, { type: 'bandpass', f: 1800, to: 260, q: 1.2, gain: .12 }); },
  hiss() { this.noise(.9, { type: 'highpass', f: 2500, to: 6000, gain: .07 }); },
  whine(d) { this.tone(240, d, { type: 'sawtooth', gain: .07, to: 3200, lp: 5000, attack: d * .8 }); },
  boom() { this.noise(4.2, { f: 2600, to: 50, gain: .95, attack: .02 }); this.tone(94, 3.2, { gain: .8, to: 26, attack: .02 }); this.noise(1.2, { type: 'highpass', f: 900, gain: .3 }); }
};

/* ---------- Voice: the browser's own speech, when it has one ---------- */
const Voice = {
  on: true, v: null,
  pick() {
    try {
      const vs = speechSynthesis.getVoices();
      this.v = vs.find(v => /en-GB/i.test(v.lang) && /female|serena|kate|libby|sonia|martha/i.test(v.name)) || vs.find(v => /en-GB/i.test(v.lang)) || vs.find(v => /^en/i.test(v.lang)) || null;
    } catch (e) {}
  },
  say(text, o = {}) {
    if (!this.on || !('speechSynthesis' in window)) return;
    const go = () => {
      try {
        const u = new SpeechSynthesisUtterance(text);
        if (this.v) u.voice = this.v;
        u.rate = o.rate || .96; u.pitch = .85; u.volume = .9; speechSynthesis.speak(u);
      } catch (e) {}
    };
    try { if (o.urgent && (speechSynthesis.speaking || speechSynthesis.pending)) { speechSynthesis.cancel(); setTimeout(go, 40); } else go(); } catch (e) {}
  },
  stop() { try { speechSynthesis.cancel(); } catch (e) {} }
};

/* ---------- State ---------- */
let st;
function fresh() {
  const order = [0, 1, 2, 3];
  for (let i = 3; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [order[i], order[j]] = [order[j], order[i]]; }
  let code = ''; for (let i = 0; i < 6; i++) code += Math.floor(Math.random() * 10);
  return {
    stage: 'standby', t0: performance.now(), guard: false, armStart: 0, armSecs: 0,
    code, sealBroken: false, entry: '', coTimes: [], cadence: null, recallTimes: [], cadenceMatch: null, auth: { co: false, xo: false, ce: false },
    voiceTarget: .32 + Math.random() * .5, voiceHold: 0,
    keyA: false, keyB: false, keysDone: false,
    dur: prefs.dur, audible: prefs.audible, silenced: false,
    order, pulled: [],
    instab: .06, endAt: 0, remaining: prefs.dur, lastSec: null, fired: new Set(),
    recallOpen: false, attempts: 0, recallEntry: '', recalledAt: 0,
    sys: { life: 3, eng: 2, rails: 2, comp: 1, comms: 1, sens: 1 }, tripped: {},
    nav: { x: 4000, y: 0, vx: 0, vy: 0, h: 270, cmd: 270, th: 0, acc: 0 },
    evacOn: false, evacRate: 0, gone: 0, near: 0, far: 0, podMarks: [], airWarned: false,
    incidents: [], incidentN: 0, incidentIn: 6,
    purgeOn: false, purge: 0, buoy: false, distress: false, ack: false, ackIn: 0, cargo: false,
    aboard: TOTAL, podsAway: 0, secLeft: SECTIONS.map(s => s.crew), secState: SECTIONS.map(() => ''), podAway: SECTIONS.map(s => s.pods.map(() => false)),
    outcome: null
  };
}
// Run fn later, unless the console was reset in the meantime.
function later(ms, fn) { const me = st; setTimeout(() => { if (st === me) fn(); }, ms); }

/* ---------- Small view helpers ---------- */
const shell = $('shell'), logEl = $('log'), timerEl = $('timer');
const stepEls = [...$('steps').children];
const colors = {};
function readColors() {
  const cs = getComputedStyle(document.body);
  for (const k of ['accent', 'mute', 'ink', 'line', 'ok', 'warn', 'crit']) colors[k] = cs.getPropertyValue('--' + k).trim();
}
function setLight(name) {
  if (name === 'base') name = prefs.base;
  document.body.dataset.light = name; readColors();
  const m = document.querySelector('meta[name="theme-color"]'); if (m) m.content = getComputedStyle(document.body).getPropertyValue('--room').trim();
}
function clockText() { const s = Math.floor((performance.now() - st.t0) / 1000); return pad(Math.floor(s / 60)) + ':' + pad(s % 60); }
function fmt(sec) { sec = Math.max(0, sec); return 'T-' + pad(Math.floor(sec / 60)) + ':' + pad(Math.floor(sec % 60)) + '.' + pad(Math.floor(sec * 100 % 100)); }
function plain(sec) { sec = Math.round(sec); const m = Math.floor(sec / 60), s = sec % 60; return m ? m + ' min ' + s + ' s' : s + ' s'; }
function log(text, kind) {
  const li = document.createElement('li'), tm = document.createElement('time'), sp = document.createElement('span');
  if (kind) li.dataset.kind = kind;
  tm.textContent = clockText(); sp.textContent = text; li.append(tm, sp); logEl.append(li);
  while (logEl.children.length > 90) logEl.firstChild.remove();
  logEl.scrollTop = logEl.scrollHeight;
}
function setText(el, text) { if (el.textContent !== text) el.textContent = text; }
function renderSlots(el, entry) { [...el.children].forEach((s, i) => { s.textContent = entry[i] || ''; }); }
function shake(el, cls) { el.classList.remove(cls); void el.offsetWidth; el.classList.add(cls); }
function buildSlots(el) { for (let i = 0; i < 6; i++) el.append(document.createElement('span')); }
function buildPad(host, onKey) {
  for (const k of ['1', '2', '3', '4', '5', '6', '7', '8', '9', 'Clear', '0', 'Enter']) {
    const b = document.createElement('button'); b.type = 'button'; b.className = 'key' + (k.length > 1 ? ' word' : ''); b.textContent = k;
    b.addEventListener('click', () => onKey(k)); host.append(b);
  }
}
function padEnabled(host, on) { for (const b of host.children) b.disabled = !on; }
// A control that must be pressed and held. Works with mouse, touch and the keyboard.
function holdable(el, ms, h) {
  let raf = 0, t0 = 0, active = false;
  const begin = () => {
    if (active || el.disabled) return;
    if (h.start && h.start() === false) return;
    active = true; t0 = performance.now(); el.classList.add('holding');
    const step = () => {
      if (!active) return;
      const p = Math.min(1, (performance.now() - t0) / ms); h.progress && h.progress(p);
      if (p >= 1) { active = false; el.classList.remove('holding'); h.done && h.done(); return; }
      raf = requestAnimationFrame(step);
    };
    step();
  };
  const end = () => {
    if (!active) return;
    active = false; cancelAnimationFrame(raf); el.classList.remove('holding'); h.progress && h.progress(0); h.cancel && h.cancel();
  };
  let pid = null, keyAt = -1e9;
  el.addEventListener('pointerdown', e => { if (e.button || active) return; pid = e.pointerId; try { el.setPointerCapture(e.pointerId); } catch (err) {} begin(); });
  for (const ev of ['pointerup', 'pointercancel', 'lostpointercapture']) el.addEventListener(ev, e => { if (e.pointerId === pid) end(); });
  el.addEventListener('blur', end);
  el.addEventListener('keydown', e => { if (e.key === ' ' || e.key === 'Enter') { keyAt = performance.now(); if (!e.repeat) { e.preventDefault(); begin(); } } });
  el.addEventListener('keyup', e => { if (e.key === ' ' || e.key === 'Enter') { keyAt = performance.now(); end(); } });
  // A click with no pointer and no key behind it comes from a screen reader, switch or voice control, which cannot hold. Let it through.
  el.addEventListener('click', e => { if (e.detail !== 0 || active || el.disabled || performance.now() - keyAt < 500) return; if (h.start && h.start() === false) return; h.progress && h.progress(1); h.done && h.done(); });
  el.addEventListener('contextmenu', e => e.preventDefault());
}
// Disabling the focused control drops focus to the page. Hand it to something sensible instead.
function passFocus(from, to) { if (to && (from === document.activeElement || from.contains(document.activeElement))) to.focus({ preventScroll: true }); }

/* ---------- Stage changes ---------- */
function setStage(stage, focus = true) {
  st.stage = stage; document.body.dataset.stage = stage; setLight(LIGHT[stage]);
  $('statusText').textContent = STATUS[stage];
  const idx = ORDER.indexOf(stage) < 0 ? ORDER.length : ORDER.indexOf(stage);
  stepEls.forEach((li, i) => {
    li.dataset.state = i < idx ? 'done' : i === idx ? 'current' : 'todo';
    if (i === idx) li.setAttribute('aria-current', 'step'); else li.removeAttribute('aria-current');
  });
  const over = ended();
  if (over) tab = 'destruct';
  for (const b of tabBtns) { b.disabled = over && b.dataset.tab !== 'destruct'; }
  showDeck();
  if (stage !== 'auth' && Mic.stream) stopMic();
  if (stage === 'countdown' || stage === 'destroyed') stopCamera();
  if (focus && tab === 'destruct') { const hd = $(DECK[stage]).querySelector('h3'); if (hd) hd.focus({ preventScroll: true }); }
  renderFuse();
}
// Four stations share the deck. Destruct shows whichever step the sequence has reached.
let tab = 'destruct';
const tabBtns = [...$('tabs').children];
const ended = () => st.stage === 'recalled' || st.stage === 'destroyed';
function showDeck() {
  const show = tab === 'destruct' ? DECK[st.stage] : 'tab-' + tab;
  for (const id of PANES) $(id).hidden = id !== show;
  for (const b of tabBtns) { const on = b.dataset.tab === tab; b.setAttribute('aria-selected', String(on)); b.tabIndex = on ? 0 : -1; }
}
function setTab(name, focus) {
  if (ended() && name !== 'destruct') return;
  tab = name; showDeck(); Snd.key();
  if (focus) { const hd = $(tab === 'destruct' ? DECK[st.stage] : 'tab-' + tab).querySelector('h3'); if (hd) hd.focus({ preventScroll: true }); }
}
tabBtns.forEach((b, i) => {
  b.addEventListener('click', () => setTab(b.dataset.tab, false));
  b.addEventListener('keydown', e => {
    const step = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0; if (!step) return;
    e.preventDefault(); const nb = tabBtns[(i + step + tabBtns.length) % tabBtns.length];
    if (!nb.disabled) { setTab(nb.dataset.tab, false); nb.focus(); }
  });
});
function renderFuse() {
  const s = st.stage, live = s === 'countdown' || s === 'recalled' || s === 'destroyed';
  if (!live) {
    timerEl.textContent = fmt(st.dur);
    $('fuseLabel').textContent = ORDER.indexOf(s) > ORDER.indexOf('fuse') ? 'Fuse set' : 'Fuse';
    const rl = $('recallLine'); rl.dataset.state = 'idle'; rl.textContent = s === 'standby' ? 'Not armed' : 'Armed, not committed';
  }
}

/* ---------- Step 1: arm ---------- */
$('guard').addEventListener('click', () => {
  if (st.stage !== 'standby' || st.guard) return;
  st.guard = true; st.armStart = performance.now();
  $('armswitch').classList.add('open'); $('guard').disabled = true; $('armSwitch').disabled = false;
  $('armHint').textContent = 'Guard up. Throw the switch to arm the console.';
  Snd.servo(); log('Guard lifted on master arm.');
  $('armSwitch').focus({ preventScroll: true });
});
$('armSwitch').addEventListener('click', () => {
  if (st.stage !== 'standby' || !st.guard || $('armSwitch').getAttribute('aria-checked') === 'true') return;
  $('armSwitch').setAttribute('aria-checked', 'true');
  Snd.thunk(); Snd.powerDown();
  log('Master arm on. Main lighting to emergency power.', 'crit');
  Voice.say('Console armed. Three authorizations required.');
  setLight('amber');
  later(700, () => setStage('auth'));
});

/* ---------- Step 2: three authorizations ---------- */
const coSlots = $('coSlots'), coPad = $('coPad'), palm = $('palm'), tune = $('tune');
buildSlots(coSlots); buildPad(coPad, coKey);
const cadenceBars = [...$('cadence').children];
function gaps(times) { const g = []; for (let i = 1; i < times.length; i++) g.push(times[i] - times[i - 1]); return g; }
function renderCadence(times) {
  const g = gaps(times);
  cadenceBars.forEach((b, i) => { b.style.height = (g[i] == null ? 2 : Math.round(2 + 18 * clamp(g[i] / 700))) + 'px'; });
  if (g.length) { const mean = g.reduce((a, b) => a + b, 0) / g.length; $('cadenceText').textContent = 'Keystroke cadence: ' + Math.round(mean) + ' ms between keys'; }
  else $('cadenceText').textContent = 'Keystroke cadence: waiting';
}
// How alike two typing rhythms are, 0 to 100. Real timing, compared gap by gap.
function cadenceLike(a, b) {
  if (!a || a.length !== 5 || b.length !== 5) return null;
  let diff = 0, sum = 0; for (let i = 0; i < 5; i++) { diff += Math.abs(a[i] - b[i]); sum += a[i] + b[i]; }
  return Math.round(100 * (1 - diff / Math.max(1, sum)));
}
function coKey(k) {
  if (st.stage !== 'auth' || st.auth.co) return;
  Snd.key();
  if (k === 'Enter') {
    if (st.entry.length < 6) { $('coHint').textContent = 'The code has six digits.'; return; }
    if (st.entry === st.code) {
      st.cadence = gaps(st.coTimes); passFocus(coPad, $('deck-auth').querySelector('h3')); padEnabled(coPad, false); $('coHint').textContent = 'Code accepted.';
      const mean = st.cadence.reduce((a, b) => a + b, 0) / st.cadence.length;
      bio('Keys', Math.round(mean) + ' ms per key', 'live'); accept('co');
    }
    else {
      st.entry = ''; st.coTimes = []; shake(coSlots, 'bad'); Snd.err(); log('Commanding officer code rejected.', 'crit');
      $('coHint').textContent = st.sealBroken ? 'That code was not recognised. Check it against the sealed orders.' : 'That code was not recognised. Scan a retina to open the sealed orders and read it.';
    }
  }
  else if (k === 'Clear') { st.entry = ''; st.coTimes = []; }
  else if (k === 'Back') { st.entry = st.entry.slice(0, -1); st.coTimes.pop(); }
  else if (st.entry.length < 6) { st.entry += k; st.coTimes.push(performance.now()); }
  renderSlots(coSlots, st.entry); renderCadence(st.coTimes);
}
// Palm scanner. Reads real pointer contacts: how many, and how far they drift while the scan runs.
const Palm = { pts: new Map(), p: 0, active: false, byKey: false, maxN: 0, drift: 0 };
function palmBegin(byKey) {
  if (Palm.active || st.stage !== 'auth' || st.auth.xo) return;
  Palm.active = true; Palm.byKey = byKey; Palm.p = 0; Palm.maxN = 0; Palm.drift = 0;
  palm.classList.add('holding'); Snd.servo(); $('palmHint').textContent = 'Scanning. Hold still.';
}
function palmStop(why) {
  if (!Palm.active) return;
  Palm.active = false; palm.classList.remove('holding');
  for (const c of Palm.pts.values()) c.el.remove(); Palm.pts.clear();
  if (why === 'done') return;
  Palm.p = 0; palm.style.setProperty('--p', 0); Snd.err();
  $('palmHint').textContent = why === 'moved' ? 'Your hand moved ' + Math.round(Palm.drift) + ' px. Hold still and scan again.' : 'Scan incomplete. Keep your palm on the pad until it finishes.';
}
function stepPalm(dt) {
  if (!Palm.active) return;
  const n = Palm.byKey ? 1 : Palm.pts.size; let drift = 0;
  for (const c of Palm.pts.values()) drift = Math.max(drift, Math.hypot(c.x - c.x0, c.y - c.y0));
  Palm.drift = Math.max(Palm.drift, drift); Palm.maxN = Math.max(Palm.maxN, n);
  setText($('palmRead'), Palm.byKey ? 'Keyboard hold, steadiness not measured' : 'Contacts ' + n + ', drift ' + Math.round(Palm.drift) + ' px');
  if (drift > 18) { palmStop('moved'); return; }
  Palm.p = Math.min(1, Palm.p + dt / 1.4 * (n >= 3 ? 1.7 : 1)); palm.style.setProperty('--p', Palm.p);
  if (Palm.p >= 1) {
    const read = Palm.byKey ? 'Keyboard hold' : Palm.maxN + (Palm.maxN === 1 ? ' contact, ' : ' contacts, ') + Math.round(Palm.drift) + ' px drift';
    palmStop('done'); palm.classList.add('done'); passFocus(palm, $('deck-auth').querySelector('h3')); palm.disabled = true;
    $('palmHint').textContent = 'Palm print matched.'; bio('Palm', read, Palm.byKey ? 'emu' : 'live'); accept('xo');
  }
}
palm.addEventListener('pointerdown', e => {
  if (e.button || st.stage !== 'auth' || st.auth.xo || palm.disabled) return;
  try { palm.setPointerCapture(e.pointerId); } catch (err) {}
  const r = palm.getBoundingClientRect(), el = document.createElement('span'); el.className = 'contact';
  const size = Math.max(40, Math.min(90, Math.max(e.width || 0, e.height || 0) * 1.6));
  el.style.cssText = 'left:' + (e.clientX - r.left) + 'px;top:' + (e.clientY - r.top) + 'px;width:' + size + 'px;height:' + size + 'px;margin:' + (-size / 2) + 'px 0 0 ' + (-size / 2) + 'px';
  palm.append(el); Palm.pts.set(e.pointerId, { x0: e.clientX, y0: e.clientY, x: e.clientX, y: e.clientY, el });
  if (!Palm.active) palmBegin(false);
});
palm.addEventListener('pointermove', e => {
  const c = Palm.pts.get(e.pointerId); if (!c) return;
  c.x = e.clientX; c.y = e.clientY; const r = palm.getBoundingClientRect(); c.el.style.left = (e.clientX - r.left) + 'px'; c.el.style.top = (e.clientY - r.top) + 'px';
});
for (const ev of ['pointerup', 'pointercancel', 'lostpointercapture']) palm.addEventListener(ev, e => {
  const c = Palm.pts.get(e.pointerId); if (!c) return;
  c.el.remove(); Palm.pts.delete(e.pointerId); if (!Palm.pts.size && !Palm.byKey) palmStop('lift');
});
palm.addEventListener('keydown', e => { if ((e.key === ' ' || e.key === 'Enter') && !e.repeat) { e.preventDefault(); palmBegin(true); } });
palm.addEventListener('keyup', e => { if ((e.key === ' ' || e.key === 'Enter') && Palm.byKey) palmStop('lift'); });
palm.addEventListener('blur', () => { if (Palm.byKey) palmStop('lift'); });
palm.addEventListener('contextmenu', e => e.preventDefault());
let palmKeyAt = -1e9;
palm.addEventListener('keydown', e => { if (e.key === ' ' || e.key === 'Enter') palmKeyAt = performance.now(); });
palm.addEventListener('keyup', e => { if (e.key === ' ' || e.key === 'Enter') palmKeyAt = performance.now(); });
palm.addEventListener('click', e => {
  if (e.detail !== 0 || Palm.active || performance.now() - palmKeyAt < 500 || st.stage !== 'auth' || st.auth.xo) return;
  palmBegin(true); Palm.p = 1;   // activated by assistive tech, which cannot hold
});

// One line per reading in the biometrics panel, marked live or emulated.
function bio(row, text, src) {
  $('bio' + row).textContent = text; const chip = $('src' + row);
  chip.dataset.src = src || ''; chip.textContent = src === 'live' ? 'Live' : src === 'emu' ? 'Emulated' : '';
}
function accept(who) {
  if (st.auth[who]) return;
  st.auth[who] = true;
  const tag = $('tag-' + who); tag.dataset.ok = 'true'; tag.textContent = 'Accepted';
  Snd.ok(); log(OFFICER[who] + ' authorization accepted.', 'ok');
  if (st.auth.co && st.auth.xo && st.auth.ce) {
    Voice.say('Authorization complete. Turn both keys.');
    later(900, () => setStage('keys'));
  } else Voice.say(OFFICER[who] + ' confirmed.');
}
// Voiceprint. Emulated with a slider, or for real: hum, and the page tracks the pitch of your voice.
const voiceCv = $('voiceCanvas'), voiceG = voiceCv.getContext('2d');
const Mic = { stream: null, an: null, buf: null, v: null, hz: 0, muteUntil: 0, denied: false };
const targetHz = () => 100 * Math.pow(4, st.voiceTarget);
// Pitch of a block of samples by normalised difference (the idea behind YIN). Returns 0 for silence or noise.
function detectPitch(buf, rate) {
  const n = buf.length; let rms = 0; for (let i = 0; i < n; i++) rms += buf[i] * buf[i];
  if (Math.sqrt(rms / n) < .012) return 0;
  const minLag = Math.floor(rate / 520), maxLag = Math.min(Math.floor(rate / 70), n >> 1), N = n - maxLag;
  const d = new Float32Array(maxLag + 1); let run = 0;
  for (let lag = 1; lag <= maxLag; lag++) {
    let sum = 0; for (let i = 0; i < N; i += 2) { const q = buf[i] - buf[i + lag]; sum += q * q; }
    run += sum; d[lag] = run ? sum * lag / run : 1;
  }
  for (let lag = minLag; lag < maxLag; lag++) if (d[lag] < .16) {
    while (lag + 1 < maxLag && d[lag + 1] < d[lag]) lag++;
    const a = d[lag - 1], b = d[lag], c = d[lag + 1], shift = (a - c) / (2 * (a - 2 * b + c) || 1);
    return rate / (lag + clamp(shift, -1, 1));
  }
  return 0;
}
function stopMic() {
  if (Mic.stream) Mic.stream.getTracks().forEach(t => t.stop());
  try { Mic.src && Mic.src.disconnect(); } catch (e) {}
  Mic.stream = Mic.an = Mic.src = null; Mic.v = null; Mic.hz = 0;
  tune.hidden = false; $('micBtn').textContent = 'Hum it instead'; $('tuneLabel').textContent = 'Carrier';
}
async function useMic() {
  if (Mic.stream) { stopMic(); return; }
  if (st.stage !== 'auth' || st.auth.ce) return;
  const me = st;
  try {
    Snd.ensure(); if (!Snd.ctx || !navigator.mediaDevices) throw new Error('no audio');
    const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false } });
    if (st !== me || st.stage !== 'auth' || st.auth.ce || Mic.stream) { stream.getTracks().forEach(t => t.stop()); return; }
    Mic.stream = stream; Mic.src = Snd.ctx.createMediaStreamSource(stream); Mic.an = Snd.ctx.createAnalyser(); Mic.an.fftSize = 2048;
    Mic.src.connect(Mic.an); Mic.buf = new Float32Array(2048);
    tune.hidden = true; $('micBtn').textContent = 'Use the slider'; $('tuneLabel').textContent = 'Your voice';
    log('Microphone live for voiceprint. Audio stays on this page.');
  } catch (e) { stopMic(); Mic.denied = true; $('micBtn').textContent = 'No microphone here'; $('micBtn').disabled = true; }
}
$('micBtn').addEventListener('click', useMic);
$('toneBtn').addEventListener('click', () => { Snd.tone(targetHz(), 1.3, { gain: .14, attack: .05 }); Mic.muteUntil = performance.now() + 1700; });
function stepVoice(t, dt) {
  let v = tune.value / 1000, heard = true; const live = !!Mic.an;
  if (live && !st.auth.ce) {
    let hz = 0;
    if (performance.now() > Mic.muteUntil) { Mic.an.getFloatTimeDomainData(Mic.buf); hz = detectPitch(Mic.buf, Snd.ctx.sampleRate); }
    if (hz) {
      const want = targetHz(); let f = hz;        // any octave of the tone counts
      while (f < want / 1.414) f *= 2; while (f > want * 1.414) f /= 2;
      const nv = Math.log(f / 100) / Math.log(4); Mic.v = Mic.v == null ? nv : Mic.v + (nv - Mic.v) * .35; Mic.hz = hz;
    } else heard = false;
    v = Mic.v;
  }
  if (!st.auth.ce) {
    const d = v == null ? 1 : Math.abs(v - st.voiceTarget), tol = live ? .04 : .02;
    const pct = Math.round(clamp(1 - d / .3) * 100) + '% match';
    setText($('matchVal'), live ? (heard && Mic.hz ? Math.round(Mic.hz) + ' Hz, ' + pct : 'Listening') : pct);
    if (!live && tune.getAttribute('aria-valuetext') !== pct) tune.setAttribute('aria-valuetext', pct);
    if (heard && d < tol) {
      st.voiceHold += dt; setText($('voiceHint'), live ? 'In tune. Hold the note.' : 'Matched. Hold still.');
      if (st.voiceHold > .9) {
        bio('Voice', live ? Math.round(Mic.hz) + ' Hz hummed' : 'Tuned by slider', live ? 'live' : 'emu');
        tune.disabled = true; $('micBtn').disabled = true; setText($('voiceHint'), 'Voiceprint matched.'); setText($('matchVal'), '100% match');
        stopMic(); accept('ce');
      }
    } else {
      if (heard) st.voiceHold = 0;                 // a breath does not reset the hold, a wrong note does
      setText($('voiceHint'), live ? 'Hum the tone, around ' + Math.round(targetHz()) + ' Hz, and hold it for a second. Play the tone to hear it.' : (Mic.denied ? 'The microphone is not available here. ' : '') + 'Tune the slider until the two traces overlap, then hold still.');
    }
  }
  fit(voiceCv); const w = voiceCv.width, h = voiceCv.height, g = voiceG; if (!w) return;
  g.clearRect(0, 0, w, h);
  const wave = (val, color, width, amp) => {
    const f = 3 + val * 20; g.strokeStyle = color; g.lineWidth = width * dpr; g.beginPath();
    for (let x = 0; x <= w; x += 2 * dpr) {
      const u = x / w, y = h / 2 + Math.sin(u * f * TAU + (reduced() ? 0 : t * 2.4)) * Math.sin(u * Math.PI) * h * amp;
      x ? g.lineTo(x, y) : g.moveTo(x, y);
    }
    g.stroke();
  };
  wave(st.voiceTarget, colors.mute, 1.5, .34);
  if (st.auth.ce) wave(st.voiceTarget, colors.ok, 2, .34);
  else if (v != null) wave(v, colors.accent, 2, heard ? .34 : .06);
}

/* ---------- Step 3: two keys ---------- */
let keyTimer = 0;
function turnKey(k) {
  if (st.stage !== 'keys' || st.keysDone || st['key' + k]) return;
  const other = k === 'A' ? 'B' : 'A';
  st['key' + k] = true; $('key' + k).classList.add('turned'); Snd.thunk();
  if (st['key' + other]) {
    st.keysDone = true; clearTimeout(keyTimer); $('keyWindow').classList.remove('running');
    $('keyHint').textContent = 'Both keys turned.'; Snd.ok(); log('Both keys turned. Destruct circuit closed.', 'ok');
    Voice.say('Keys accepted. Set the fuse.');
    later(800, () => setStage('fuse'));
  } else {
    $('keyHint').textContent = 'Key ' + k + ' turned. Turn key ' + other + ' now.';
    shake($('keyWindow'), 'running');
    const me = st;
    keyTimer = setTimeout(() => {
      if (st !== me || st.keysDone) return;
      st['key' + k] = false; $('key' + k).classList.remove('turned'); $('keyWindow').classList.remove('running');
      $('keyHint').textContent = 'Too slow. Key ' + k + ' sprang back. Turn both within two seconds.';
      Snd.err(); log('Key ' + k + ' released. Second key not turned in time.');
    }, 2000);
  }
}
$('keyA').addEventListener('click', () => turnKey('A'));
$('keyB').addEventListener('click', () => turnKey('B'));

/* ---------- Step 4: fuse ---------- */
function markFuse() { for (const r of document.querySelectorAll('input[name="fuse"]')) r.parentElement.classList.toggle('on', r.checked); }
$('fuseForm').addEventListener('change', () => {
  const r = document.querySelector('input[name="fuse"]:checked');
  st.dur = r ? +r.value : 60; st.audible = $('audible').checked; st.remaining = st.dur;
  prefs.dur = st.dur; prefs.audible = st.audible; savePrefs(); renderFuse(); markFuse(); Snd.key();
});
$('fuseForm').addEventListener('submit', e => {
  e.preventDefault(); if (st.stage !== 'fuse') return;
  Snd.thunk(); log('Fuse set to ' + SPOKEN[st.dur].toLowerCase() + (st.audible ? '.' : ', silent countdown.'));
  Voice.say('Fuse set. ' + SPOKEN[st.dur] + '. Withdraw the reactor interlocks.');
  setStage('interlocks'); renderRods();
});

/* ---------- Step 5: interlocks and commit ---------- */
const rodsEl = $('rods'), rodEls = [], commitBtn = $('commit'), commitRing = $('commitRing');
ROD.forEach((name, i) => {
  const b = document.createElement('button'); b.type = 'button'; b.className = 'rod';
  b.innerHTML = '<span class="rod-core"></span><span class="rod-name">' + name + '</span>';
  rodsEl.append(b); rodEls.push(b);
  holdable(b, 800, {
    start() {
      if (st.stage !== 'interlocks' || st.pulled.includes(i)) return false;
      const want = st.order[st.pulled.length];
      if (want !== i) { shake(b, 'refuse'); Snd.err(); log('Interlock ' + name + ' refused. Withdraw ' + ROD[want] + ' first.'); return false; }
      Snd.servo();
    },
    progress(p) { b.style.setProperty('--p', p); },
    done() {
      st.pulled.push(i); b.style.setProperty('--p', 1); b.classList.add('out'); Snd.thunk(); Snd.hiss();
      const left = 4 - st.pulled.length;
      log('Interlock ' + name + ' withdrawn. ' + (left ? left + ' still holding.' : 'Nothing is holding the field shut.'), left ? undefined : 'crit');
      renderRods();
      if (!left) { Voice.say('All interlocks withdrawn. Hold to commit.'); commitBtn.focus({ preventScroll: true }); }
    }
  });
});
function renderRods() {
  const next = st.order[st.pulled.length];
  rodEls.forEach((b, i) => {
    const out = st.pulled.includes(i);
    b.classList.toggle('out', out); b.classList.toggle('next', i === next && st.stage !== 'standby');
    b.style.setProperty('--p', out ? 1 : 0);
    b.setAttribute('aria-label', 'Interlock ' + ROD[i] + (out ? ', withdrawn' : i === next ? ', next. Press and hold to withdraw.' : ', holding'));
  });
  const o = $('order'); o.textContent = 'Order ';
  st.order.forEach((r, n) => { const c = document.createElement('b'); c.textContent = ROD[r]; if (n < st.pulled.length) c.className = 'done'; else if (n === st.pulled.length) c.className = 'now'; o.append(c); });
  o.setAttribute('aria-label', 'Order: ' + st.order.map(r => ROD[r]).join(', ') + (next == null ? '. All withdrawn.' : '. Next is ' + ROD[next] + '.'));
  const ready = st.pulled.length === 4;
  commitBtn.disabled = !ready; $('commitText').textContent = ready ? 'Hold to commit' : 'Commit locked';
  $('commitHint').textContent = ready ? 'Hold for two seconds. After this the countdown runs.' : 'Unlocks when all four rods are out.';
}
holdable(commitBtn, 1800, {
  start() { if (st.stage !== 'interlocks' || st.pulled.length < 4) return false; Snd.charge(1.8); },
  progress(p) { commitRing.style.strokeDashoffset = 440 * (1 - p); },
  done() { if (st.stage === 'interlocks' && st.pulled.length === 4) startCountdown(); },
  cancel() { $('commitHint').textContent = 'Released early. Hold the button down for two full seconds.'; }
});

/* ---------- Countdown ---------- */
const recallSlots = $('recallSlots'), recallPad = $('recallPad');
buildSlots(recallSlots); buildPad(recallPad, recallKey);
function renderPips() {
  const p = $('pips'); p.textContent = '';
  for (let i = 0; i < MAX_ATTEMPTS; i++) { const d = document.createElement('i'); if (i < st.attempts) d.className = 'spent'; p.append(d); }
  const left = MAX_ATTEMPTS - st.attempts;
  p.append(document.createTextNode(left + (left === 1 ? ' attempt left' : ' attempts left')));
}
function startCountdown() {
  const now = performance.now();
  st.armSecs = (now - st.armStart) / 1000; st.endAt = now + st.dur * 1000; st.remaining = st.dur; st.lastSec = null; st.recallOpen = true;
  setStage('countdown');
  $('fuseLabel').textContent = 'Time to core breach';
  const rl = $('recallLine'); rl.dataset.state = 'open'; rl.textContent = 'Recall open until T-10 s';
  $('recallHint').textContent = 'Recall is open.'; $('silenceBtn').hidden = !st.audible; renderPips(); logEl.setAttribute('aria-live', 'off');
  Snd.thunk(); if (st.audible) Snd.klaxon();
  log('Destruct committed. ' + SPOKEN[st.dur] + ' to core breach.', 'crit');
  if (st.audible) Voice.say('Destruct sequence committed. ' + SPOKEN[st.dur] + ' to core breach.' + (st.aboard ? ' All hands to escape pods.' : ''), { urgent: true });
  if (st.aboard && !st.evacOn) soundEvac(true);
}
function onSecond(sec) {
  if (sec <= 0) return;
  if (!st.audible) { if (sec <= 10) Snd.softTick(); }
  else {
    Snd.tick(sec);
    if (!st.silenced && sec % 2 === 0) Snd.klaxon();
    if (sec <= 10) Voice.say(NUMERALS[sec], { urgent: true, rate: 1.25 });
    else if (VOICE_MARKS[sec] && sec < st.dur - 4) Voice.say(VOICE_MARKS[sec], { urgent: true });
  }
  if (sec === 4) Snd.whine(4);
  if (sec === 5 && !reduced()) shell.classList.add('shake');
}
function stepCountdown(now) {
  const rem = Math.max(0, (st.endAt - now) / 1000); st.remaining = rem;
  timerEl.textContent = fmt(rem);
  const p = 1 - rem / st.dur, sec = Math.ceil(rem);
  if (sec !== st.lastSec) { st.lastSec = sec; onSecond(sec); }
  for (const [at, text, kind] of EVENTS) if (p >= at && !st.fired.has(at)) { st.fired.add(at); log(text, kind); }
  if (st.recallOpen && rem <= RECALL_CLOSE) closeRecall('time');
  if (rem <= 0) detonate();
}
function closeRecall(why) {
  st.recallOpen = false; passFocus(recallPad, $('recallTitle')); padEnabled(recallPad, false);
  $('recallTitle').textContent = why === 'time' ? 'Recall closed' : 'Recall locked out'; $('recallPadWrap').hidden = true; $('pips').hidden = true;
  const rl = $('recallLine'); rl.dataset.state = 'closed'; rl.textContent = why === 'time' ? 'Recall closed' : 'Recall locked out';
  if (why === 'time') { $('recallHint').textContent = 'The recall window has closed. Nothing on this console can stop it now.'; log('Recall window closed.', 'crit'); }
  else { $('recallHint').textContent = 'Three wrong codes. Recall is locked out.'; log('Recall locked out after three wrong codes.', 'crit'); Voice.say('Recall locked out.', { urgent: true }); }
}
function recallKey(k) {
  if (st.stage !== 'countdown' || !st.recallOpen) return;
  Snd.key();
  if (k === 'Enter') {
    if (st.recallEntry.length < 6) { $('recallHint').textContent = 'The code has six digits.'; return; }
    if (st.recallEntry === st.code) {
      st.cadenceMatch = cadenceLike(st.cadence, gaps(st.recallTimes));
      if (st.cadenceMatch != null) log('Keystroke cadence ' + st.cadenceMatch + '% like the commanding officer\'s.');
      recall(); return;
    }
    st.attempts++; st.recallEntry = ''; st.recallTimes = []; shake(recallSlots, 'bad'); Snd.err(); renderPips();
    log('Recall code rejected.', 'crit');
    if (st.attempts >= MAX_ATTEMPTS) closeRecall('lockout');
    else $('recallHint').textContent = 'That code was not recognised. It is the six digits on the sealed orders.';
  }
  else if (k === 'Clear') { st.recallEntry = ''; st.recallTimes = []; }
  else if (k === 'Back') { st.recallEntry = st.recallEntry.slice(0, -1); st.recallTimes.pop(); }
  else if (st.recallEntry.length < 6) { st.recallEntry += k; st.recallTimes.push(performance.now()); }
  renderSlots(recallSlots, st.recallEntry);
}
$('silenceBtn').addEventListener('click', () => {
  st.silenced = !st.silenced; $('silenceBtn').setAttribute('aria-pressed', String(st.silenced));
  $('silenceBtn').textContent = st.silenced ? 'Klaxon silenced' : 'Silence klaxon';
});
function recall() {
  st.recalledAt = st.remaining; st.outcome = 'recalled'; st.recallOpen = false;
  shell.classList.remove('shake');
  timerEl.textContent = fmt(st.recalledAt);
  $('fuseLabel').textContent = 'Recalled at';
  const rl = $('recallLine'); rl.dataset.state = 'recalled'; rl.textContent = 'Destruct recalled';
  log('Destruct recalled with ' + st.recalledAt.toFixed(1) + ' seconds left.', 'ok');
  log(st.podsAway ? st.podsAway + ' pods holding station for recovery.' : 'No pods had launched.');
  Snd.powerUp(); Snd.ok();
  Voice.say('Destruct sequence recalled. Containment restoring.' + (st.podsAway ? ' Pods, hold station for recovery.' : ''), { urgent: true });
  $('endTitle').textContent = 'Destruct recalled';
  $('endCopy').textContent = 'Containment is restoring and the interlocks are driving back in. ' + (st.podsAway ? 'The pods are holding station for recovery.' : 'Nobody had left the ship.') + ' The ship is ' + km().toFixed(1) + ' km from Tethys Anchorage. Someone will want a word with the commanding officer.';
  logEl.setAttribute('aria-live', 'polite'); fillDebrief($('debrief'));
  setStage('recalled');
  later(2600, () => setLight('base'));
}
function detonate() {
  st.outcome = 'destroyed'; st.recallOpen = false; st.remaining = 0;
  shell.classList.remove('shake'); Voice.stop();
  timerEl.textContent = fmt(0);
  log('Core breach.', 'crit');
  Snd.boom();
  const clear = km() >= SAFE_KM, adrift = Math.round(st.far);
  $('afterTitle').textContent = verdict();
  $('afterCopy').textContent = 'The Perihelion is gone. ' + (clear ? 'The core breached ' + km().toFixed(1) + ' km out, clear of Tethys Anchorage. ' : 'The core breached ' + km().toFixed(1) + ' km from Tethys Anchorage, inside the ' + SAFE_KM + ' km blast radius. ')
    + (stranded() ? stranded() + ' crew were still aboard.' : adrift ? adrift + ' crew are adrift in pods the tugs cannot reach.' : 'All ' + TOTAL + ' crew are in pods the tugs can reach.');
  fillDebrief($('afterDebrief'));
  setStage('destroyed', false);
  shell.inert = true; $('aftermath').hidden = false; runBlast();
  later(reduced() ? 500 : 3600, () => { $('aftercard').classList.add('show'); $('afterTitle').focus({ preventScroll: true }); });
}
// Crew not in a launched pod. Anyone still boarding when the ship goes is counted as aboard.
const stranded = () => TOTAL - Math.round(st.near + st.far);
// The five things the orders asked for, as they stand right now.
function objectives() {
  const crew = stranded() === 0 && st.far < 1, clear = km() >= SAFE_KM;
  return [crew, clear, st.purge >= 1, st.buoy, st.distress];
}
function verdict() {
  const o = objectives(), met = o.filter(Boolean).length;
  if (!o[1]) return 'The anchorage was inside the blast';
  if (stranded()) return 'Crew left aboard';
  return met === 5 ? 'Textbook scuttle' : met === 4 ? 'A clean scuttle, nearly' : met === 3 ? 'Board of inquiry convened' : 'Court martial pending';
}
function fillDebrief(dl) {
  const rows = [];
  if (st.outcome !== 'destroyed') rows.push(['Recalled with', st.recalledAt.toFixed(1) + ' s left']);
  rows.push(['Crew within tug reach', Math.round(st.near) + ' of ' + TOTAL]);
  if (st.far >= 1) rows.push(['Crew adrift', String(Math.round(st.far))]);
  if (stranded()) rows.push([st.outcome === 'destroyed' ? 'Lost with the ship' : 'Still aboard', String(stranded())]);
  rows.push([st.outcome === 'destroyed' ? 'Range at breach' : 'Range', km().toFixed(1) + ' km'], ['Computer core', st.purge >= 1 ? 'Purged' : Math.round(st.purge * 100) + '% purged'],
    ['Log buoy', st.buoy ? 'Away' : st.outcome === 'destroyed' ? 'Lost with the ship' : 'Aboard'], ['Anchorage', st.ack ? 'Warned' : st.distress ? 'Warned, no reply yet' : 'Never warned'],
    ['Arming to commit', plain(st.armSecs)], ['Fuse', SPOKEN[st.dur]], ['Incidents handled', st.incidents.filter(i => i.done).length + ' of ' + st.incidents.length], ['Wrong recall codes', String(st.attempts)]);
  if (st.cadenceMatch != null) rows.push(['Typing rhythm match', st.cadenceMatch + '%']);
  dl.textContent = '';
  for (const [k, v] of rows) { const d = document.createElement('div'), dt = document.createElement('dt'), dd = document.createElement('dd'); dt.textContent = k; dd.textContent = v; d.append(dt, dd); dl.append(d); }
}

/* ---------- Ship and crew ---------- */
const podEls = [], secRows = [], hulls = {};
(function buildShip() {
  const NS = 'http://www.w3.org/2000/svg', podsG = $('pods'), list = $('sections');
  SECTIONS.forEach(s => {
    hulls[s.id] = [...document.querySelectorAll('[data-sec="' + s.id + '"]')];
    podEls.push(s.pods.map(p => { const c = document.createElementNS(NS, 'circle'); c.setAttribute('class', 'pod'); c.setAttribute('cx', p[0]); c.setAttribute('cy', p[1]); c.setAttribute('r', 2.6); podsG.append(c); return c; }));
    const li = document.createElement('li');
    li.innerHTML = '<span></span><span class="bar"><i></i></span><span class="n"></span>';
    li.children[0].textContent = s.name; list.append(li);
    secRows.push({ li, bar: li.querySelector('i'), n: li.querySelector('.n') });
  });
})();
function renderShip() {
  SECTIONS.forEach((s, i) => {
    const row = secRows[i], state = st.secState[i];
    row.n.textContent = st.secLeft[i]; row.bar.style.transform = 'scaleX(' + st.secLeft[i] / s.crew + ')';
    row.li.dataset.state = state; hulls[s.id].forEach(h => { h.dataset.state = state; });
    s.pods.forEach((p, j) => {
      const el = podEls[i][j], away = st.podAway[i][j];
      el.classList.toggle('away', away); el.style.transform = away ? 'translate(' + p[2] + 'px,' + p[3] + 'px)' : '';
    });
  });
  $('aboard').textContent = st.aboard; $('podsAway').textContent = st.podsAway + ' of ' + POD_COUNT;
}
// Move crew off the ship, section by section, launching each pod as it fills.
function applyEvac() {
  let gone = Math.floor(st.gone + 1e-6), launched = false;
  if (TOTAL - gone === st.aboard) return;
  st.aboard = TOTAL - gone;
  SECTIONS.forEach((s, i) => {
    const out = Math.min(s.crew, gone); gone -= out;
    const left = s.crew - out, state = out === 0 ? '' : left === 0 ? 'clear' : 'evac';
    if (st.secState[i] !== state) { st.secState[i] = state; if (state === 'clear') log(s.name + ' clear.'); }
    st.secLeft[i] = left;
    const k = Math.floor(out / s.crew * s.pods.length + 1e-6);
    for (let n = 0; n < k; n++) if (!st.podAway[i][n]) {
      st.podAway[i][n] = true; st.podsAway++; launched = true;
      const share = s.crew / s.pods.length, far = km() > TUG_KM;
      if (far) st.far += share; else st.near += share;
      st.podMarks.push({ x: st.nav.x, y: st.nav.y, far });
      log('Pod ' + st.podsAway + ' away from ' + s.name.toLowerCase() + (far ? ', beyond tug range.' : '.'), far ? 'crit' : undefined);
    }
  });
  if (launched) Snd.pod();
  if (st.aboard === 0) { st.evacOn = false; log('All hands away.', 'ok'); if (st.stage !== 'countdown' || st.remaining > 12) Voice.say('All hands away.'); }
  renderShip();
}

/* ---------- Ship management: helm, power, operations, incidents ---------- */
const range = () => Math.hypot(st.nav.x, st.nav.y);
const km = () => range() / 1000;
const pw = id => st.tripped[id] ? 0 : st.sys[id];
const awayBearing = () => (Math.atan2(st.nav.x, st.nav.y) * 180 / Math.PI + 360) % 360;
function soundEvac(auto) {
  if (st.evacOn || st.aboard === 0 || ended()) return;
  st.evacOn = true;
  log(auto ? 'General evacuation sounded with the countdown.' : 'General evacuation sounded. All hands to escape pods.', 'crit');
  if (!auto) { Snd.klaxon(); Voice.say('General evacuation. All hands to escape pods.'); }
  renderOps();
}
function stepShip(dt) {
  const n = st.nav;
  // Helm: turn toward the ordered heading, then burn along wherever the bow points.
  const d = ((n.cmd - n.h + 540) % 360) - 180;
  n.h = (n.h + Math.sign(d) * Math.min(Math.abs(d), TURN_RATE * dt) + 360) % 360;
  n.acc = ACC_MAX * pw('eng') / SYS_MAX * n.th * (st.cargo ? 1.15 : 1);
  const r = n.h * Math.PI / 180;
  n.vx += Math.sin(r) * n.acc * dt; n.vy += Math.cos(r) * n.acc * dt; n.x += n.vx * dt; n.y += n.vy * dt;
  // Evacuation.
  if (st.evacOn && st.aboard > 0) {
    const thin = pw('life') * AIR_PER_UNIT < st.aboard;
    if (thin && !st.airWarned) log('Air is thinning. Life support cannot carry ' + st.aboard + ' crew at this power. The evacuation slows by half.', 'crit');
    st.airWarned = thin;
    const blocked = st.incidents.some(i => i.blocks && !i.done);
    st.evacRate = blocked ? 0 : CREW_RATE * pw('rails') * (thin ? .5 : 1);
    st.gone = Math.min(TOTAL, st.gone + st.evacRate * dt); applyEvac();
    st.incidentIn -= dt;
    if (st.incidentIn <= 0 && st.incidentN < 4 && st.aboard > 40) { spawnIncident(); st.incidentIn = 9 + Math.random() * 7; }
  } else st.evacRate = 0;
  for (const i of st.incidents) if (i.venting > 0) { i.venting -= dt; if (i.venting <= 0) resolveIncident(i); }
  // Computer core purge.
  if (st.purgeOn && st.purge < 1) {
    st.purge = Math.min(1, st.purge + pw('comp') / SYS_MAX / PURGE_SECS * dt);
    if (st.purge >= 1) { log('Computer core purged. Nothing left to salvage.', 'ok'); Snd.ok(); }
  }
  // The anchorage answers a few seconds after the call goes out.
  if (st.distress && !st.ack) { st.ackIn -= dt; if (st.ackIn <= 0) { st.ack = true; log('Tethys Anchorage acknowledges. Tugs holding at ' + TUG_KM + ' km for your pods.', 'ok'); Snd.ok(); } }
}

// Incidents: things that go wrong while people are trying to leave.
function spawnIncident() {
  const si = st.secLeft.findIndex(v => v > 0); if (si < 0) return;
  const where = SECTIONS[si].name.toLowerCase(); let kind = ['jam', 'fire', 'trip'][Math.floor(Math.random() * 3)], inc;
  if (kind === 'trip') {
    const live = SYS.filter(s => s.id !== 'life' && st.sys[s.id] > 0 && !st.tripped[s.id]);
    if (!live.length) kind = 'jam';
    else { const sy = live[Math.floor(Math.random() * live.length)]; st.tripped[sy.id] = true; inc = { kind, sys: sy.id, title: sy.name + ' breaker tripped', body: 'The system draws nothing until the breaker is reset.', act: 'Reset breaker', blocks: false }; }
  }
  if (kind === 'jam') inc = { kind, title: 'Pod clamp jammed, ' + where, body: 'Launches have stopped until the clamp is cycled.', act: 'Hold to cycle clamp', blocks: true };
  if (kind === 'fire') inc = { kind, title: 'Fire in the ' + where + ' corridor', body: 'Crew cannot reach the pods. Venting the corridor takes three seconds.', act: 'Vent corridor', blocks: true };
  inc.n = ++st.incidentN; inc.done = false; inc.venting = 0; st.incidents.push(inc);
  log(inc.title + '.', 'crit'); Snd.err(); if (st.stage !== 'countdown' || st.remaining > 12) Voice.say(inc.title + '.');
  renderIncidents(); renderPower();
}
function resolveIncident(inc) {
  if (inc.done) return;
  inc.done = true; inc.venting = 0; if (inc.kind === 'trip') delete st.tripped[inc.sys];
  log(inc.kind === 'trip' ? SYS.find(s => s.id === inc.sys).name + ' breaker reset.' : inc.kind === 'jam' ? 'Clamp cycled. Launches resume.' : 'Corridor vented. Fire out.', 'ok');
  Snd.ok(); renderIncidents(); renderPower();
}
function renderIncidents() {
  const host = $('incidents'), had = host.contains(document.activeElement); host.textContent = '';
  const open = st.incidents.filter(i => !i.done);
  for (const inc of open) {
    const li = document.createElement('li'), box = document.createElement('div'), b = document.createElement('b'), p = document.createElement('p'), btn = document.createElement('button');
    b.textContent = inc.title; p.className = 'hint'; p.textContent = inc.venting > 0 ? 'Venting.' : inc.body; box.append(b, p);
    btn.type = 'button'; btn.className = 'btn' + (inc.kind === 'jam' ? ' hold' : ''); btn.textContent = inc.venting > 0 ? 'Venting' : inc.act; btn.disabled = inc.venting > 0;
    if (inc.kind === 'jam') holdable(btn, 900, { start() { Snd.servo(); }, done() { resolveIncident(inc); } });
    else if (inc.kind === 'fire') btn.addEventListener('click', () => { if (inc.venting > 0 || inc.done) return; inc.venting = 3; Snd.hiss(); renderIncidents(); });
    else btn.addEventListener('click', () => resolveIncident(inc));
    li.append(box, btn); host.append(li);
  }
  if (!open.length) { const li = document.createElement('li'); li.className = 'none'; li.textContent = st.incidents.length ? 'All incidents dealt with.' : 'Nothing yet. Trouble tends to start once the evacuation does.'; host.append(li); }
  const badge = $('opsBadge'); badge.hidden = !open.length; badge.textContent = open.length;
  $('tabbtn-ops').setAttribute('aria-label', 'Operations' + (open.length ? ', ' + open.length + (open.length === 1 ? ' incident' : ' incidents') : ''));
  if (had) host.focus({ preventScroll: true });
}

// Engineering: ten units of power between six systems.
const sysRows = {};
(function buildSystems() {
  const host = $('systems');
  for (const s of SYS) {
    const li = document.createElement('li');
    li.innerHTML = '<div><b></b><small></small></div><span class="pips" aria-hidden="true"><i></i><i></i><i></i><i></i></span><span class="stepper"><button type="button">\u2212</button><button type="button">+</button></span>';
    li.querySelector('b').textContent = s.name;
    const [less, more] = li.querySelectorAll('button');
    less.setAttribute('aria-label', 'Less power to ' + s.name); more.setAttribute('aria-label', 'More power to ' + s.name);
    less.addEventListener('click', () => setPower(s.id, -1)); more.addEventListener('click', () => setPower(s.id, 1));
    host.append(li); sysRows[s.id] = { li, note: li.querySelector('small'), pips: [...li.querySelectorAll('.pips i')], less, more };
  }
})();
const used = () => SYS.reduce((a, s) => a + st.sys[s.id], 0);
function setPower(id, by) {
  if (ended()) return;
  const v = st.sys[id] + by; if (v < 0 || v > SYS_MAX) return;
  if (by > 0 && used() >= POWER) { Snd.err(); $('powerHint').textContent = 'No free power. Take a unit from another system first.'; return; }
  st.sys[id] = v; $('powerHint').textContent = ''; Snd.key(); renderPower();
}
function renderPower() {
  const u = used(), free = POWER - u, over = ended();
  $('powerText').textContent = u + ' of ' + POWER + ' units in use' + (free ? ', ' + free + ' free' : '');
  $('powerFill').style.transform = 'scaleX(' + u / POWER + ')';
  const note = {
    life: () => 'Carries ' + st.sys.life * AIR_PER_UNIT + ' crew. ' + st.aboard + ' aboard.',
    eng: () => st.sys.eng ? Math.round(ACC_MAX * st.sys.eng / SYS_MAX * (st.cargo ? 1.15 : 1)) + ' m/s\u00B2 at full throttle.' : 'No thrust.',
    rails: () => st.sys.rails ? (CREW_RATE * st.sys.rails) + ' crew a second off the ship.' : 'Pods cannot launch.',
    comp: () => st.sys.comp ? 'A full purge takes ' + Math.round(PURGE_SECS * SYS_MAX / st.sys.comp) + ' s.' : 'Purge stalled.',
    comms: () => st.sys.comms ? 'Transmitter ready.' : 'Transmitter dark.',
    sens: () => st.sys.sens ? 'Navigation plot live.' : 'Navigation plot dark.'
  };
  for (const s of SYS) {
    const row = sysRows[s.id], v = st.sys[s.id], trip = !!st.tripped[s.id];
    row.pips.forEach((p, i) => p.classList.toggle('on', i < v && !trip));
    row.li.dataset.state = trip ? 'tripped' : ''; row.note.textContent = trip ? 'Breaker tripped. Reset it in Operations.' : note[s.id]();
    row.less.disabled = over || v <= 0; row.more.disabled = over || v >= SYS_MAX || free <= 0;
    row.li.setAttribute('aria-label', s.name + ', ' + v + ' of ' + SYS_MAX + ' units' + (trip ? ', breaker tripped' : ''));
  }
}

// Operations.
function renderOps() {
  const over = ended(), blocked = st.incidents.some(i => i.blocks && !i.done);
  $('evacBtn').disabled = over || st.aboard === 0; $('evacBtn').textContent = st.evacOn ? 'Stand down' : 'Sound evacuation';
  setText($('evacState'), st.aboard === 0 ? 'All hands away.' : !st.evacOn ? (st.gone > 0 ? 'Stood down. ' : 'Not sounded. ') + st.aboard + ' aboard.'
    : blocked ? 'Stopped by an incident. ' + st.aboard + ' aboard.' : !pw('rails') ? 'Pods cannot launch. The launch rails have no power.'
    : 'Leaving at ' + st.evacRate.toFixed(1) + ' crew a second. ' + st.aboard + ' aboard.');
  $('distressBtn').disabled = over || st.distress; $('distressBtn').textContent = st.distress ? 'Sent' : 'Transmit';
  setText($('distressState'), st.ack ? 'Acknowledged. Tugs are holding at ' + TUG_KM + ' km.' : st.distress ? 'Sent. Waiting for a reply.' : pw('comms') ? 'Tells the anchorage to stand clear and send tugs.' : 'Comms has no power. Give it a unit in Engineering.');
  $('purgeBtn').disabled = over || st.purgeOn; $('purgeBtn').textContent = st.purge >= 1 ? 'Purged' : st.purgeOn ? 'Purging' : 'Start purge';
  $('purgeFill').style.transform = 'scaleX(' + st.purge + ')';
  setText($('purgeState'), st.purge >= 1 ? 'Wiped. Nothing left to salvage.' : !st.purgeOn ? 'Navigation logs, codes and charts are still in memory.' : pw('comp') ? Math.round(st.purge * 100) + '% wiped.' : Math.round(st.purge * 100) + '% wiped. Stalled: the computer core has no power.');
  $('buoyBtn').disabled = over || st.buoy; $('buoyBtn').textContent = st.buoy ? 'Away' : 'Launch buoy';
  setText($('buoyState'), st.buoy ? 'Away and transmitting.' : 'Carries the ship\'s record home.');
  $('cargoBtn').disabled = over || st.cargo; $('cargoBtn').textContent = st.cargo ? 'Jettisoned' : 'Hold to jettison';
  setText($('cargoState'), st.cargo ? 'Gone. Engines are 15% stronger.' : 'Dropping it makes the ship lighter and the engines 15% stronger.');
}
$('evacBtn').addEventListener('click', () => {
  if (ended() || st.aboard === 0) return;
  if (st.evacOn) { st.evacOn = false; log('Evacuation stood down. ' + st.aboard + ' still aboard.'); renderOps(); } else soundEvac(false);
});
$('distressBtn').addEventListener('click', () => {
  if (ended() || st.distress) return;
  if (!pw('comms')) { Snd.err(); renderOps(); return; }
  st.distress = true; st.ackIn = 4; Snd.key(); log('Distress call sent: scuttling in progress, stand clear ' + SAFE_KM + ' km, tugs requested.'); renderOps();
});
$('purgeBtn').addEventListener('click', () => { if (ended() || st.purgeOn) return; st.purgeOn = true; Snd.servo(); log('Computer core purge started.'); renderOps(); });
$('buoyBtn').addEventListener('click', () => { if (ended() || st.buoy) return; st.buoy = true; Snd.pod(); log('Log buoy launched.'); renderOps(); });
holdable($('cargoBtn'), 1200, { start() { if (ended() || st.cargo) return false; Snd.servo(); }, done() { st.cargo = true; Snd.thunk(); Snd.hiss(); log('Cargo jettisoned. The ship is lighter by a fifth.'); renderOps(); renderPower(); } });

// Objectives, kept current while the ship is still there.
const objRows = [...$('objs').children];
function renderObjs() {
  const o = objectives(), adrift = Math.round(st.far), dark = !pw('sens');
  const text = [Math.round(st.near) + ' of ' + TOTAL + (adrift ? ', ' + adrift + ' adrift' : ''), dark ? 'Sensors dark' : km().toFixed(1) + ' km',
    st.purge >= 1 ? 'Done' : st.purgeOn ? Math.round(st.purge * 100) + '%' : 'Not started', st.buoy ? 'Away' : 'Aboard', st.ack ? 'Acknowledged' : st.distress ? 'Sent' : 'Not sent'];
  objRows.forEach((li, i) => { li.dataset.state = o[i] ? 'done' : i === 0 && adrift ? 'bad' : ''; setText($('obj' + i), text[i]); });
}

// Helm.
const navCv = $('nav'), navG = navCv.getContext('2d'); let navView = 30000;
function orderHeading(deg) { st.nav.cmd = ((Math.round(deg) % 360) + 360) % 360; $('heading').value = st.nav.cmd; }
$('heading').addEventListener('input', () => { if (!ended()) orderHeading(+$('heading').value); });
$('throttle').addEventListener('input', () => { if (!ended()) st.nav.th = +$('throttle').value / 100; });
$('awayBtn').addEventListener('click', () => { if (ended()) return; orderHeading(awayBearing()); Snd.key(); });
$('stopBtn').addEventListener('click', () => { if (ended()) return; st.nav.th = 0; $('throttle').value = 0; Snd.key(); });
function navPoint(e) {
  if (ended() || !navCv.width) return;
  const b = navCv.getBoundingClientRect(), k = (Math.min(b.width, b.height) / 2 - 14) / navView;
  const sx = b.left + b.width / 2 + st.nav.x * k, sy = b.top + b.height / 2 - st.nav.y * k;
  const dx = e.clientX - sx, dy = sy - e.clientY; if (Math.hypot(dx, dy) < 6) return;
  orderHeading(Math.atan2(dx, dy) * 180 / Math.PI);
}
navCv.addEventListener('pointerdown', e => { try { navCv.setPointerCapture(e.pointerId); } catch (err) {} navPoint(e); });
navCv.addEventListener('pointermove', e => { if (e.buttons || e.pointerType === 'touch') navPoint(e); });
function renderHelm() {
  const n = st.nav, sp = Math.hypot(n.vx, n.vy), dark = !pw('sens');
  setText($('navRange'), dark ? 'No sensors' : km().toFixed(1) + ' km'); setText($('navSpeed'), sp < 1000 ? Math.round(sp) + ' m/s' : (sp / 1000).toFixed(2) + ' km/s');
  setText($('navHeading'), pad(Math.round(n.h) % 360).padStart(3, '0') + '\u00B0'); setText($('navAcc'), n.acc.toFixed(1) + ' m/s\u00B2');
  setText($('headingOut'), String(n.cmd).padStart(3, '0') + '\u00B0'); setText($('throttleOut'), Math.round(n.th * 100) + '%');
  const off = Math.abs(((awayBearing() - n.h + 540) % 360) - 180);
  setText($('helmHint'), st.tripped.eng ? 'The engine breaker has tripped. Reset it in Operations.' : !pw('eng') ? 'Engines have no power. Give them some in Engineering.' : km() >= SAFE_KM ? 'Clear of the anchorage.' : n.th === 0 ? (off < 20 ? 'Bow is pointing away. Open the throttle.' : 'The bow points ' + Math.round(off) + '\u00B0 off the way out. Turning takes time.')
    : off > 90 ? 'You are burning toward the anchorage.' : 'Burning. ' + (SAFE_KM - km()).toFixed(1) + ' km to go.');
  for (const id of ['heading', 'throttle', 'awayBtn', 'stopBtn']) $(id).disabled = ended();
}
function drawNav() {
  fit(navCv); const w = navCv.width, h = navCv.height, g = navG; if (!w) return;
  const n = st.nav, want = Math.max(30000, range() * 1.3); navView += (want - navView) * .08;
  const cx = w / 2, cy = h / 2, k = (Math.min(w, h) / 2 - 14 * dpr) / navView, X = x => cx + x * k, Y = y => cy - y * k;
  g.clearRect(0, 0, w, h); g.font = '500 ' + 11 * dpr + 'px "Red Hat Mono", monospace'; g.textBaseline = 'middle';
  if (!pw('sens')) { g.fillStyle = colors.mute; g.textAlign = 'center'; g.fillText('No sensor power', cx, cy); return; }
  // Range rings: tug reach and the safe line.
  const ring = (m, color, dash, label) => {
    g.strokeStyle = color; g.lineWidth = dpr; g.setLineDash(dash); g.beginPath(); g.arc(cx, cy, m * k, 0, TAU); g.stroke(); g.setLineDash([]);
    if (m * k < Math.min(w, h) / 2 - 4 * dpr) { g.fillStyle = color; g.textAlign = 'center'; g.fillText(label, cx, cy - m * k - 8 * dpr); }
  };
  for (let m = 5000; m < navView; m *= 2) {
    g.strokeStyle = colors.line; g.lineWidth = dpr; g.beginPath(); g.arc(cx, cy, m * k, 0, TAU); g.stroke();
    if (m * k > 26 * dpr) { g.fillStyle = colors.mute; g.textAlign = 'center'; g.fillText(m / 1000 + ' km', cx, cy + m * k + 9 * dpr); }
  }
  g.fillStyle = colors.mute; g.textAlign = 'left'; g.fillText('N', 10 * dpr, 14 * dpr); g.strokeStyle = colors.mute; g.lineWidth = dpr; g.beginPath(); g.moveTo(13 * dpr, 40 * dpr); g.lineTo(13 * dpr, 24 * dpr); g.lineTo(10 * dpr, 29 * dpr); g.moveTo(13 * dpr, 24 * dpr); g.lineTo(16 * dpr, 29 * dpr); g.stroke();
  ring(TUG_KM * 1000, colors.ok, [5 * dpr, 5 * dpr], 'Tug reach ' + TUG_KM + ' km'); ring(SAFE_KM * 1000, colors.mute, [], 'Safe beyond ' + SAFE_KM + ' km');
  // The anchorage.
  g.strokeStyle = colors.ink; g.lineWidth = 1.5 * dpr; g.beginPath(); g.arc(cx, cy, 5 * dpr, 0, TAU); g.moveTo(cx - 9 * dpr, cy); g.lineTo(cx + 9 * dpr, cy); g.moveTo(cx, cy - 9 * dpr); g.lineTo(cx, cy + 9 * dpr); g.stroke();
  g.fillStyle = colors.ink; g.textAlign = 'right'; g.fillText('Tethys Anchorage', cx - 12 * dpr, cy - 13 * dpr);
  // Pods already away.
  for (const p of st.podMarks) { g.fillStyle = p.far ? colors.crit : colors.ok; g.beginPath(); g.arc(X(p.x), Y(p.y), 2.4 * dpr, 0, TAU); g.fill(); }
  // During the countdown, the blast radius the ship is carrying with it.
  const sx = X(n.x), sy = Y(n.y);
  if (st.stage === 'countdown') { g.strokeStyle = colors.crit; g.lineWidth = 1.5 * dpr; g.setLineDash([2 * dpr, 4 * dpr]); g.beginPath(); g.arc(sx, sy, SAFE_KM * 1000 * k, 0, TAU); g.stroke(); g.setLineDash([]); }
  // Velocity, ordered heading, and the ship.
  const sp = Math.hypot(n.vx, n.vy);
  if (sp > 1) { const len = Math.min(60, 14 + sp / 40) * dpr; g.strokeStyle = colors.accent; g.lineWidth = dpr; g.beginPath(); g.moveTo(sx, sy); g.lineTo(sx + n.vx / sp * len, sy - n.vy / sp * len); g.stroke(); }
  const cr = n.cmd * Math.PI / 180; g.strokeStyle = colors.mute; g.setLineDash([3 * dpr, 3 * dpr]); g.beginPath(); g.moveTo(sx, sy); g.lineTo(sx + Math.sin(cr) * 34 * dpr, sy - Math.cos(cr) * 34 * dpr); g.stroke(); g.setLineDash([]);
  g.save(); g.translate(sx, sy); g.rotate(n.h * Math.PI / 180);
  if (n.acc > 0) { g.fillStyle = colors.warn; g.beginPath(); g.moveTo(-3 * dpr, 6 * dpr); g.lineTo(0, (10 + 8 * n.th) * dpr); g.lineTo(3 * dpr, 6 * dpr); g.fill(); }
  g.fillStyle = colors.accent; g.beginPath(); g.moveTo(0, -9 * dpr); g.lineTo(6 * dpr, 7 * dpr); g.lineTo(0, 4 * dpr); g.lineTo(-6 * dpr, 7 * dpr); g.closePath(); g.fill(); g.restore();
}

/* ---------- Telemetry ---------- */
const TELE = [
  { range: [100, 950], text: v => Math.round(v) + ' MK', level: v => v > 700 ? 'crit' : v > 400 ? 'warn' : 'ok' },
  { range: [0, 100], text: v => Math.round(v) + '%', level: v => v < 25 ? 'crit' : v < 60 ? 'warn' : 'ok' },
  { range: [0, 220], text: v => Math.round(v) + ' bar', level: v => v < 50 ? 'crit' : v < 150 ? 'warn' : 'ok' },
  { range: [0, 40], text: v => v.toFixed(1) + '\u00D7', level: v => v > 18 ? 'crit' : v > 5 ? 'warn' : 'ok' }
];
TELE.forEach((t, i) => { t.hist = []; t.val = $('tv' + i); t.cv = $('ts' + i); t.g = t.cv.getContext('2d'); t.li = t.cv.parentElement; });
function stepTele() {
  const s = st.instab, n = () => Math.random() - .5;
  const pulled = st.stage === 'recalled' ? 0 : st.pulled.length;
  const burn = st.stage === 'countdown' ? clamp((1 - st.remaining / st.dur) / .56) : 0;
  const vals = [
    148 + 760 * s * s * (1 + .04 * n()) + 1.5 * n(),
    clamp(100 * Math.pow(clamp(1 - (s - .06) / .94), .9) + (s > .09 ? 1.6 * n() : 0), 0, 100),
    Math.max(0, 212 * (1 - .2 * pulled) * (1 - burn) + (pulled || burn ? 3 * n() : .8 * n())),
    1 + 39 * s * s * s * (1 + .06 * n())
  ];
  TELE.forEach((t, i) => {
    const v = vals[i], lvl = t.level(v);
    t.hist.push(v); if (t.hist.length > 48) t.hist.shift();
    t.val.textContent = t.text(v); t.li.dataset.level = lvl;
    fit(t.cv); const w = t.cv.width, h = t.cv.height, g = t.g; if (!w) return;
    g.clearRect(0, 0, w, h);
    const [lo, hi] = t.range, c = lvl === 'ok' ? colors.ink : colors[lvl];
    const X = k => k / 47 * (w - 4 * dpr) + 2 * dpr, Y = val => h - 3 * dpr - clamp((val - lo) / (hi - lo)) * (h - 6 * dpr);
    const off = 48 - t.hist.length;
    g.beginPath(); t.hist.forEach((val, k) => { k ? g.lineTo(X(k + off), Y(val)) : g.moveTo(X(k + off), Y(val)); });
    g.strokeStyle = c; g.lineWidth = 1.5 * dpr; g.lineJoin = 'round'; g.stroke();
    g.beginPath(); g.arc(X(47), Y(v), 2.4 * dpr, 0, TAU); g.fillStyle = c; g.fill();
  });
  const pct = Math.round(s * 100);
  setText($('instabVal'), pct + '%');
  setText($('coreState'), s < .1 ? 'Containment stable' : s < .32 ? 'Safeties released' : s < .62 ? 'Field weakening' : s < .86 ? 'Field failing' : 'Breach imminent');
}

/* ---------- The reactor window ---------- */
let dpr = 1;
function fit(cv) {
  const w = Math.round(cv.clientWidth * dpr), h = Math.round(cv.clientHeight * dpr);
  if (cv.width !== w || cv.height !== h) { cv.width = w; cv.height = h; }
}
const rcv = $('reactor'), rg = rcv.getContext('2d');
const HEAT = [[0, [118, 184, 255]], [.3, [140, 214, 255]], [.5, [255, 198, 98]], [.75, [255, 112, 70]], [1, [255, 72, 52]]];
function heat(s) {
  for (let i = 1; i < HEAT.length; i++) if (s <= HEAT[i][0]) {
    const [a, ca] = HEAT[i - 1], [b, cb] = HEAT[i], u = (s - a) / (b - a);
    return ca.map((v, k) => Math.round(v + (cb[k] - v) * u));
  }
  return HEAT[HEAT.length - 1][1];
}
const ringAng = [0, 0, 0, 0], ringOpen = [0, 0, 0, 0];
const motes = Array.from({ length: 150 }, () => ({ a: Math.random() * TAU, r: .2 + Math.random() * .9, sp: (.3 + Math.random() * .9) * (Math.random() < .5 ? -1 : 1), k: Math.random() }));
const arcs = Array.from({ length: 26 }, () => ({ a: Math.random() * TAU, w: .3 + Math.random() * .8, ph: Math.random() * TAU }));
function drawReactor(t, dt) {
  fit(rcv); const w = rcv.width, h = rcv.height, g = rg; if (!w || !h) return;
  const s = st.instab, calm = reduced() ? .3 : 1;
  g.globalCompositeOperation = 'source-over'; g.clearRect(0, 0, w, h);
  const jit = s > .7 && !reduced() ? (s - .7) * 14 * dpr : 0;
  const cx = w / 2 + (Math.random() - .5) * jit, side = rcv.clientWidth < rcv.parentElement.clientWidth * .9, cy = h * (side ? .53 : .385) + (Math.random() - .5) * jit, R = side ? Math.min(w * .35, h * .345) : Math.min(w * .29, h * .285);
  const [cr, cg, cb] = heat(s), col = a => 'rgba(' + cr + ',' + cg + ',' + cb + ',' + a + ')';

  // Bezel: degree ticks, crosshair, and an arc that fills with instability.
  g.lineWidth = dpr;
  for (let i = 0; i < 72; i++) {
    const a = i * TAU / 72, major = i % 6 === 0, r1 = R * 1.1, r2 = R * (major ? 1.16 : 1.13);
    g.strokeStyle = 'rgba(170,192,224,' + (major ? .4 : .16) + ')';
    g.beginPath(); g.moveTo(cx + Math.cos(a) * r1, cy + Math.sin(a) * r1); g.lineTo(cx + Math.cos(a) * r2, cy + Math.sin(a) * r2); g.stroke();
  }
  g.strokeStyle = 'rgba(170,192,224,.07)';
  g.beginPath(); g.moveTo(cx - R * 1.08, cy); g.lineTo(cx + R * 1.08, cy); g.moveTo(cx, cy - R * 1.08); g.lineTo(cx, cy + R * 1.08); g.stroke();
  g.strokeStyle = col(.95); g.lineWidth = 3 * dpr; g.lineCap = 'round';
  g.beginPath(); g.arc(cx, cy, R * 1.2, -Math.PI / 2, -Math.PI / 2 + Math.max(.02, s) * TAU); g.stroke(); g.lineCap = 'butt';

  g.globalCompositeOperation = 'lighter';
  const pulse = 1 + (.03 + .12 * s) * Math.sin(t * (1.6 + 9 * s * s)) * calm;
  const r0 = R * (.16 + .17 * s) * pulse;

  // Glow.
  let gr = g.createRadialGradient(cx, cy, 0, cx, cy, r0 * 4.4);
  gr.addColorStop(0, col(.5 + .35 * s)); gr.addColorStop(.28, col(.18 + .2 * s)); gr.addColorStop(1, col(0));
  g.fillStyle = gr; g.beginPath(); g.arc(cx, cy, r0 * 4.4, 0, TAU); g.fill();

  // Magnetic bottle: slow ellipses that start to wobble.
  g.lineWidth = dpr;
  for (let i = 0; i < 7; i++) {
    const rot = t * .11 * (i % 2 ? 1 : -1) * calm + i * TAU / 7;
    const ry = R * (.16 + .1 * i) * (1 + .2 * s * Math.sin(t * 3.1 + i * 1.7) * calm);
    g.strokeStyle = col(.1 + .1 * s); g.beginPath(); g.ellipse(cx, cy, R * .98, ry, rot, 0, TAU); g.stroke();
  }

  // Four containment rings, one per interlock. A withdrawn interlock opens its ring.
  const held = st.stage === 'recalled' || st.stage === 'standby';
  for (let k = 0; k < 4; k++) {
    const open = !held && st.pulled.includes(k) ? 1 : 0;
    ringOpen[k] += (open - ringOpen[k]) * Math.min(1, dt * 2.5);
    ringAng[k] += dt * (.22 + .1 * k) * (k % 2 ? -1 : 1) * (1 + 3.5 * s) * calm;
    const o = ringOpen[k], rr = R * (.58 + .13 * k) * (1 + .05 * o), n = 6 + 2 * k, seg = TAU / n, gap = seg * (.12 + .5 * o);
    g.lineWidth = R * .034 * (1 - .45 * o);
    for (let i = 0; i < n; i++) {
      const a0 = ringAng[k] + i * seg + gap / 2, flick = o > .1 && !reduced() && Math.random() < .12 * o ? .25 : 1;
      g.strokeStyle = col((.72 - .5 * o) * flick);
      g.beginPath(); g.arc(cx, cy, rr, a0, a0 + seg - gap); g.stroke();
    }
  }

  // Filaments off the core.
  g.lineWidth = 1.3 * dpr;
  for (const f of arcs) {
    const a = f.a + t * .35 * f.w * calm, reach = r0 * (1.2 + (.7 + 2.6 * s) * (.5 + .5 * Math.sin(t * (2 + 5 * f.w) * calm + f.ph)) * f.w);
    const bend = a + .5 * Math.sin(t * 1.3 + f.ph);
    g.strokeStyle = col(.22 + .25 * s);
    g.beginPath(); g.moveTo(cx + Math.cos(a) * r0 * .5, cy + Math.sin(a) * r0 * .5);
    g.quadraticCurveTo(cx + Math.cos(bend) * reach * .7, cy + Math.sin(bend) * reach * .7, cx + Math.cos(a) * reach, cy + Math.sin(a) * reach); g.stroke();
  }

  // The core itself.
  gr = g.createRadialGradient(cx, cy, 0, cx, cy, r0 * 1.35);
  gr.addColorStop(0, 'rgba(255,255,255,1)'); gr.addColorStop(.45, 'rgba(255,255,255,.85)'); gr.addColorStop(.7, col(.8)); gr.addColorStop(1, col(0));
  g.fillStyle = gr; g.beginPath(); g.arc(cx, cy, r0 * 1.35, 0, TAU); g.fill();

  // Motes held in orbit, until they are not.
  const escape = Math.max(0, s - .6) * 1.6;
  for (const m of motes) {
    m.a += dt * m.sp * (1 + 5 * s) * calm;
    if (escape) { m.r += dt * escape * (.3 + m.k) * calm; if (m.r > 1.35) m.r = .16 + Math.random() * .2; }
    const rr = R * m.r, z = (1 + m.k * 1.6) * dpr;
    g.fillStyle = col(.35 + .5 * m.k); g.fillRect(cx + Math.cos(m.a) * rr - z / 2, cy + Math.sin(m.a) * rr * (.55 + .45 * m.k) - z / 2, z, z);
  }
  g.globalCompositeOperation = 'source-over';
}
function targetInstab() {
  switch (st.stage) {
    case 'standby': return st.guard ? .08 : .06;
    case 'auth': return .12 + .035 * (st.auth.co + st.auth.xo + st.auth.ce);
    case 'keys': return .24 + .02 * (st.keyA + st.keyB);
    case 'fuse': return .3;
    case 'interlocks': return .34 + .07 * st.pulled.length;
    case 'countdown': { const p = 1 - st.remaining / st.dur; return .64 + .36 * p * p * (3 - 2 * p); }
    case 'recalled': return .07;
    default: return 1;
  }
}

/* ---------- Detonation ---------- */
let blastRun = 0;
function runBlast() {
  const cv = $('blast'), g = cv.getContext('2d'), run = ++blastRun, still = reduced();
  const W = cv.width = Math.round(innerWidth * dpr), H = cv.height = Math.round(innerHeight * dpr);
  const cx = W / 2, cy = H * .42, M = Math.hypot(W, H) / 2;
  const debris = Array.from({ length: still ? 0 : 420 }, () => ({ a: Math.random() * TAU, v: .15 + Math.pow(Math.random(), 1.6) * 1.2, z: .8 + Math.random() * 2.4, l: .55 + Math.random() * .45, c: 140 + Math.floor(Math.random() * 110) }));
  const stars = Array.from({ length: 190 }, () => ({ x: Math.random() * W, y: Math.random() * H, z: Math.random() }));
  const T0 = performance.now();
  (function step() {
    if (run !== blastRun) return;
    const t = still ? 12 : (performance.now() - T0) / 1000;
    g.globalCompositeOperation = 'source-over'; g.globalAlpha = 1; g.fillStyle = '#04060B'; g.fillRect(0, 0, W, H);
    const sa = clamp((t - 1.2) / 3); g.fillStyle = '#fff';
    for (const s of stars) { g.globalAlpha = sa * (.2 + .6 * s.z); const z = (.6 + s.z * 1.2) * dpr; g.fillRect(s.x, s.y, z, z); }
    g.globalAlpha = 1; g.globalCompositeOperation = 'lighter';
    // Fireball that cools into a remnant cloud.
    const rr = M * (.22 + .62 * (1 - Math.exp(-t * .45))), ra = .95 * Math.exp(-t / 4.2) + .2;
    const gr = g.createRadialGradient(cx, cy, 0, cx, cy, rr);
    gr.addColorStop(0, 'rgba(255,244,228,' + ra + ')'); gr.addColorStop(.18, 'rgba(255,170,96,' + ra * .8 + ')'); gr.addColorStop(.42, 'rgba(226,84,60,' + ra * .42 + ')'); gr.addColorStop(.72, 'rgba(110,84,196,' + ra * .2 + ')'); gr.addColorStop(1, 'rgba(0,0,0,0)');
    g.fillStyle = gr; g.fillRect(0, 0, W, H);
    // Shock fronts: one face on, one in the plane of the ship.
    [[1, 9, 1, 0], [.7, 5, .34, -.35], [.45, 3, .2, .5]].forEach(([speed, width, squash, tilt]) => {
      const p = clamp(t * speed / 3.6); if (p >= 1) return;
      const e = 1 - Math.pow(1 - p, 3);
      g.strokeStyle = 'rgba(255,240,222,' + (1 - p) + ')'; g.lineWidth = (width * (1 - p) + 1) * dpr;
      g.beginPath(); g.ellipse(cx, cy, M * 1.3 * e, M * 1.3 * e * squash, tilt, 0, TAU); g.stroke();
    });
    // Debris, drawn as streaks while it is still moving fast.
    g.lineCap = 'round';
    for (const d of debris) {
      const a = clamp(1 - t / (9 * d.l)); if (a <= 0) continue;
      const dist = M * d.v * (1 - Math.exp(-t * .7)), tail = M * d.v * .7 * Math.exp(-t * .7) * .12 + d.z * dpr;
      const ux = Math.cos(d.a), uy = Math.sin(d.a);
      g.strokeStyle = 'rgba(255,' + d.c + ',120,' + a + ')'; g.lineWidth = d.z * dpr;
      g.beginPath(); g.moveTo(cx + ux * (dist - tail), cy + uy * (dist - tail)); g.lineTo(cx + ux * dist, cy + uy * dist); g.stroke();
    }
    const fa = t < .12 ? t / .12 : clamp(1 - (t - .6) / 1.2);
    if (fa > 0) { g.globalCompositeOperation = 'source-over'; g.fillStyle = 'rgba(255,255,255,' + fa + ')'; g.fillRect(0, 0, W, H); }
    if (!still && t < 14) requestAnimationFrame(step);
  })();
}

/* ---------- Reset ---------- */
function renderAll() {
  $('armswitch').classList.remove('open'); $('guard').disabled = false;
  $('armSwitch').setAttribute('aria-checked', 'false'); $('armSwitch').disabled = true;
  $('armHint').textContent = 'The switch is locked under its guard.';
  for (const who of ['co', 'xo', 'ce']) { const tag = $('tag-' + who); tag.dataset.ok = 'false'; tag.textContent = 'Waiting'; }
  renderSlots(coSlots, ''); padEnabled(coPad, true); $('coHint').textContent = 'Key in the code from the sealed orders.';
  palm.classList.remove('done'); palm.disabled = false; palm.style.setProperty('--p', 0); $('palmHint').textContent = 'Press and hold until the scan finishes. Hold still. On a touch screen, three fingers scan faster.';
  tune.disabled = false; tune.value = 80;
  for (const k of ['A', 'B']) $('key' + k).classList.remove('turned');
  $('keyWindow').classList.remove('running'); $('keyHint').textContent = 'Neither key is turned.';
  $('fuse' + st.dur).checked = true; $('audible').checked = st.audible; markFuse();
  commitRing.style.strokeDashoffset = 440; renderRods();
  renderSlots(recallSlots, ''); padEnabled(recallPad, true); renderPips();
  $('silenceBtn').setAttribute('aria-pressed', 'false'); $('silenceBtn').textContent = 'Silence klaxon';
  const oc = $('ordersCode'); oc.classList.add('sealed'); oc.setAttribute('aria-hidden', 'true'); oc.textContent = '000 000';
  for (const id of ['coEcho', 'recallEcho']) $(id).hidden = true;
  Mic.denied = false; $('micBtn').textContent = 'Hum it instead'; logEl.setAttribute('aria-live', 'polite');
  $('recallTitle').textContent = 'Countdown running'; $('recallPadWrap').hidden = false; $('pips').hidden = false;
  scope.disabled = false; $('camBtn').disabled = false; Eye.p = 0; $('scopeHint').textContent = 'Press and hold the scanner.';
  $('micBtn').disabled = false; renderCadence([]); $('palmRead').textContent = 'Contacts 0, drift 0 px';
  bio('Eye', 'Not scanned'); bio('Keys', 'Not measured'); bio('Palm', 'Not scanned'); bio('Voice', 'Not matched');
  $('heading').value = st.nav.cmd; $('throttle').value = 0; $('powerHint').textContent = ''; navView = 30000;
  renderShip(); renderPower(); renderOps(); renderIncidents(); renderObjs(); renderHelm();
  $('lightBtn').textContent = prefs.base === 'night' ? 'Day lighting' : 'Night lighting';
}
function reset(byUser) {
  clearTimeout(keyTimer); Voice.stop(); blastRun++; Palm.active = false; Palm.byKey = false; for (const c of Palm.pts.values()) c.el.remove(); Palm.pts.clear(); palm.classList.remove('holding');
  st = fresh(); tab = 'destruct'; stopMic(); stopCamera();
  $('aftermath').hidden = true; $('aftercard').classList.remove('show'); shell.inert = false; shell.classList.remove('shake');
  TELE.forEach(t => { t.hist.length = 0; });
  renderAll(); logEl.textContent = '';
  setStage('standby', !!byUser);
  for (let i = 0; i < 48; i++) stepTele();
  log('Console ready. DSV Perihelion holding 4 km off Tethys Anchorage.');
  log('Orders: evacuate, stand off 50 km, purge the core, scuttle.');
  if (byUser) Snd.powerUp();
}
/* ---------- Retina scanner on the sealed orders ---------- */
// Emulated: press and hold. Live: the camera checks light, focus and stillness. It cannot tell whose eye it is.
const scope = $('scope'), scopeCv = $('scopeCanvas'), scopeG = scopeCv.getContext('2d'), camVideo = $('camVideo');
const Eye = { stream: null, p: 0, at: 0, prev: null, ok: [false, false, false], sample: document.createElement('canvas') };
Eye.sample.width = Eye.sample.height = 48; Eye.sg = Eye.sample.getContext('2d', { willReadFrequently: true });
const fibres = Array.from({ length: 110 }, () => ({ a: Math.random() * TAU, l: .55 + Math.random() * .45, o: .15 + Math.random() * .5 }));
function breakSeal(src) {
  if (st.sealBroken) return;
  st.sealBroken = true; Eye.p = 1; stopCamera();
  const oc = $('ordersCode'), shown = st.code.slice(0, 3) + ' ' + st.code.slice(3); oc.classList.remove('sealed'); oc.removeAttribute('aria-hidden'); oc.textContent = shown;
  for (const id of ['coEcho', 'recallEcho']) { $(id).hidden = false; $(id).textContent = 'Sealed orders read ' + shown; }
  passFocus(scope, oc); scope.disabled = true; $('camBtn').disabled = true; $('eyeMeters').hidden = true;
  $('scopeHint').textContent = 'Retina matched. Orders open.';
  bio('Eye', src === 'live' ? 'Matched by camera' : 'Matched', src);
  Snd.tear(); Snd.ok(); log('Retina matched. Sealed orders opened.', 'ok');
}
holdable(scope, 1300, {
  start() { if (st.sealBroken || Eye.stream) return false; Snd.servo(); $('scopeHint').textContent = 'Scanning. Keep holding.'; },
  progress(p) { Eye.p = p; },
  done() { breakSeal('emu'); },
  cancel() { Snd.err(); $('scopeHint').textContent = 'Scan incomplete. Hold the scanner until the ring closes.'; }
});
function stopCamera() {
  if (!Eye.stream) return;
  Eye.stream.getTracks().forEach(t => t.stop()); Eye.stream = null; Eye.prev = null; camVideo.srcObject = null;
  $('camBtn').textContent = 'Use the camera'; $('eyeMeters').hidden = true;
  if (!st.sealBroken) { Eye.p = 0; $('scopeHint').textContent = 'Press and hold the scanner.'; }
}
async function useCamera() {
  if (Eye.stream) { stopCamera(); return; }
  if (st.sealBroken) return;
  const me = st;
  try {
    if (!navigator.mediaDevices) throw new Error('no camera');
    const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'user', width: { ideal: 640 }, height: { ideal: 480 } }, audio: false });
    if (st !== me || st.sealBroken || Eye.stream) { stream.getTracks().forEach(t => t.stop()); return; }
    Eye.stream = stream; camVideo.srcObject = stream; await camVideo.play();
    if (Eye.stream !== stream) return;
    Eye.p = 0; Eye.prev = null; $('camBtn').textContent = 'Stop the camera'; $('eyeMeters').hidden = false;
    $('scopeHint').textContent = 'Bring one eye into the ring and hold still.';
    log('Camera live for retina scan. Video stays on this page.');
  } catch (e) { stopCamera(); $('scopeHint').textContent = 'The camera is not available here. Press and hold the scanner instead.'; }
}
$('camBtn').addEventListener('click', useCamera);
function stepEye(t, now) {
  fit(scopeCv); const w = scopeCv.width, g = scopeG; if (!w) return;
  const c = w / 2; g.globalCompositeOperation = 'source-over'; g.clearRect(0, 0, w, w);
  if (Eye.stream && camVideo.videoWidth) {
    const vw = camVideo.videoWidth, vh = camVideo.videoHeight, side = Math.min(vw, vh) * .5, sx = (vw - side) / 2, sy = (vh - side) / 2;
    g.save(); g.translate(w, 0); g.scale(-1, 1); g.drawImage(camVideo, sx, sy, side, side, 0, 0, w, w); g.restore();
    if (now - Eye.at > 110) {
      const el = Math.min(.3, (now - Eye.at) / 1000); Eye.at = now;
      Eye.sg.drawImage(camVideo, sx, sy, side, side, 0, 0, 48, 48);
      const px = Eye.sg.getImageData(0, 0, 48, 48).data, gray = new Float32Array(2304);
      let light = 0; for (let i = 0; i < 2304; i++) { gray[i] = .299 * px[i * 4] + .587 * px[i * 4 + 1] + .114 * px[i * 4 + 2]; light += gray[i]; }
      light /= 2304;
      let edge = 0; for (let y = 1; y < 47; y++) for (let x = 1; x < 47; x++) { const i = y * 48 + x; edge += Math.abs(4 * gray[i] - gray[i - 1] - gray[i + 1] - gray[i - 48] - gray[i + 48]); }
      edge /= 2116;
      let move = 99; if (Eye.prev) { move = 0; for (let i = 0; i < 2304; i++) move += Math.abs(gray[i] - Eye.prev[i]); move /= 2304; }
      Eye.prev = gray;
      Eye.ok = [light > 35 && light < 245, edge > 2.5, move < 8];
      ['mLight', 'mFocus', 'mStill'].forEach((id, i) => { $(id).dataset.ok = String(Eye.ok[i]); });
      if (Eye.ok.every(Boolean)) { Eye.p = Math.min(1, Eye.p + el / 1.6); setText($('scopeHint'), 'Scanning. Hold still.'); }
      else { Eye.p = Math.max(0, Eye.p - el / 2); setText($('scopeHint'), !Eye.ok[0] ? 'Too dark or too bright. Find even light.' : !Eye.ok[1] ? 'Out of focus. Move back a little.' : 'Hold still.'); }
      if (Eye.p >= 1) { breakSeal('live'); return; }
    }
  } else {
    // A procedural iris: fibres, a pupil that breathes, a catchlight.
    const R = c * .78, pr = R * (.36 + (reduced() ? 0 : .05 * Math.sin(t * .9)) - .1 * Eye.p), [cr, cg, cb] = st.sealBroken ? [110, 226, 180] : [126, 178, 255];
    const gr = g.createRadialGradient(c, c, pr, c, c, R); gr.addColorStop(0, 'rgba(' + cr + ',' + cg + ',' + cb + ',.55)'); gr.addColorStop(.7, 'rgba(' + cr + ',' + cg + ',' + cb + ',.22)'); gr.addColorStop(1, 'rgba(' + cr + ',' + cg + ',' + cb + ',.5)');
    g.fillStyle = gr; g.beginPath(); g.arc(c, c, R, 0, TAU); g.fill();
    g.lineWidth = dpr;
    for (const f of fibres) { g.strokeStyle = 'rgba(' + cr + ',' + cg + ',' + cb + ',' + f.o + ')'; g.beginPath(); g.moveTo(c + Math.cos(f.a) * pr, c + Math.sin(f.a) * pr); g.lineTo(c + Math.cos(f.a) * (pr + (R - pr) * f.l), c + Math.sin(f.a) * (pr + (R - pr) * f.l)); g.stroke(); }
    g.fillStyle = '#03060C'; g.beginPath(); g.arc(c, c, pr, 0, TAU); g.fill();
    g.fillStyle = 'rgba(255,255,255,.75)'; g.beginPath(); g.arc(c - pr * .45, c - pr * .5, pr * .16, 0, TAU); g.fill();
    if (Eye.p > 0 && Eye.p < 1) { const y = w * Eye.p; g.fillStyle = 'rgba(255,255,255,.8)'; g.fillRect(0, y - dpr, w, 2 * dpr); }
  }
  // Reticle and progress ring.
  g.strokeStyle = 'rgba(200,215,235,.35)'; g.lineWidth = dpr;
  for (let i = 0; i < 4; i++) { const a = i * Math.PI / 2; g.beginPath(); g.moveTo(c + Math.cos(a) * c * .84, c + Math.sin(a) * c * .84); g.lineTo(c + Math.cos(a) * c * .96, c + Math.sin(a) * c * .96); g.stroke(); }
  if (Eye.p > 0) { g.strokeStyle = st.sealBroken ? '#6EE2B4' : '#FFFFFF'; g.lineWidth = 3 * dpr; g.beginPath(); g.arc(c, c, c - 3 * dpr, -Math.PI / 2, -Math.PI / 2 + Eye.p * TAU); g.stroke(); }
}

/* ---------- Pulse: emulated, and labelled so ---------- */
const ecgCv = $('ecg'), ecgG = ecgCv.getContext('2d'), ecgBuf = new Float32Array(220); let ecgPhase = 0, ecgAcc = 0, ecgHead = 0;
const bump = (x, at, wd, amp) => amp * Math.exp(-Math.pow((x - at) / wd, 2));
const beat = x => bump(x, .18, .03, .1) + bump(x, .37, .009, -.14) + bump(x, .4, .013, 1) + bump(x, .43, .011, -.24) + bump(x, .64, .05, .24);
function stepPulse(dt) {
  const bpm = 64 + 82 * st.instab; ecgPhase += dt * bpm / 60; ecgAcc += dt * 110;
  while (ecgAcc >= 1) { ecgAcc--; ecgBuf[ecgHead] = beat((ecgPhase - ecgAcc / 110 * bpm / 60) % 1); ecgHead = (ecgHead + 1) % ecgBuf.length; }
  setText($('bioPulse'), Math.round(bpm) + ' bpm');
  fit(ecgCv); const w = ecgCv.width, h = ecgCv.height, g = ecgG; if (!w) return;
  g.clearRect(0, 0, w, h); g.strokeStyle = colors.accent; g.lineWidth = 1.5 * dpr; g.lineJoin = 'round'; g.beginPath();
  for (let i = 0; i < ecgBuf.length; i++) { const v = ecgBuf[(ecgHead + i) % ecgBuf.length], x = i / (ecgBuf.length - 1) * w, y = h * .72 - v * h * .58; i ? g.lineTo(x, y) : g.moveTo(x, y); }
  g.stroke();
}

for (const id of ['resetBtn', 'againBtn', 'afterBtn']) $(id).addEventListener('click', () => reset(true));

/* ---------- Header toggles and the keyboard ---------- */
function renderToggles() {
  $('soundBtn').setAttribute('aria-pressed', String(prefs.sound)); $('voiceBtn').setAttribute('aria-pressed', String(prefs.voice));
  $('soundBtn').textContent = prefs.sound ? 'Sound on' : 'Sound off'; $('voiceBtn').textContent = prefs.voice ? 'Voice on' : 'Voice off';
  Snd.setOn(prefs.sound); Voice.on = prefs.voice;
}
$('lightBtn').addEventListener('click', () => {
  prefs.base = prefs.base === 'night' ? 'day' : 'night'; savePrefs(); Snd.key();
  $('lightBtn').textContent = prefs.base === 'night' ? 'Day lighting' : 'Night lighting';
  if (st.stage === 'standby' || (st.stage === 'recalled' && document.body.dataset.light !== 'amber')) setLight('base');
});
$('soundBtn').addEventListener('click', () => { prefs.sound = !prefs.sound; savePrefs(); renderToggles(); if (prefs.sound) Snd.key(); });
$('voiceBtn').addEventListener('click', () => { prefs.voice = !prefs.voice; savePrefs(); renderToggles(); if (!prefs.voice) Voice.stop(); else Voice.say('Voice on.'); });
for (const ev of ['pointerdown', 'pointerup', 'click']) addEventListener(ev, () => Snd.ensure(), true);
addEventListener('keydown', e => {
  Snd.ensure();
  const el = e.target, k = e.key;
  if (e.ctrlKey || e.metaKey || e.altKey || (el.tagName === 'INPUT' && el.type !== 'range')) return;
  if (st.stage === 'keys' && tab === 'destruct') { if (e.repeat) return; if (k === 'q' || k === 'Q') turnKey('A'); else if (k === 'p' || k === 'P') turnKey('B'); return; }
  if (tab !== 'destruct') return;
  const co = st.stage === 'auth' && !st.auth.co, rc = st.stage === 'countdown' && st.recallOpen;
  const send = co ? coKey : rc ? recallKey : null; if (!send) return;
  const full = (co ? st.entry : st.recallEntry).length === 6;
  if (/^[0-9]$/.test(k)) send(k);
  else if (k === 'Backspace') { e.preventDefault(); send('Back'); }
  else if (k === 'Escape') send('Clear');
  // Enter submits a full code from anywhere except another control. On a keypad key it submits once six digits are in.
  else if (k === 'Enter' && !e.repeat && (el.tagName !== 'BUTTON' || (full && el.classList.contains('key') && el.textContent !== 'Enter'))) { e.preventDefault(); send('Enter'); }
});

/* ---------- Main loop ---------- */
let last = 0, teleAt = 0, clockAt = 0;
function frame(now) {
  requestAnimationFrame(frame);
  const raw = (now - last) / 1000 || 0, dt = Math.min(.1, raw); last = now;
  const d = Math.min(2, window.devicePixelRatio || 1); if (d !== dpr) dpr = d;
  if (!ended()) {
    // The ship keeps flying and evacuating while the tab is hidden, so step through the time that was missed.
    let left = Math.min(raw, st.stage === 'countdown' ? Math.max(.001, st.remaining) : 600);
    while (left > 0 && !ended()) { const s = Math.min(.1, left); stepShip(s); left -= s; }
  }
  if (st.stage === 'countdown') stepCountdown(now);
  st.instab += (targetInstab() - st.instab) * Math.min(1, dt * 2.2);
  const t = now / 1000;
  if (st.stage !== 'destroyed') drawReactor(t, dt);
  if (st.stage === 'auth') { stepVoice(t, dt); stepPalm(dt); }
  if (st.stage !== 'destroyed') { stepEye(t, now); stepPulse(dt); }
  if (tab === 'helm' && !ended()) drawNav();
  if (now - teleAt > 250) {
    teleAt = now; stepTele(); Snd.setHum(st.instab, st.stage !== 'destroyed');
    if (!ended()) { renderObjs(); if (tab === 'ops') renderOps(); if (tab === 'helm') renderHelm(); if (tab === 'eng') renderPower(); }
  }
  if (now - clockAt > 500) { clockAt = now; setText($('clock'), clockText()); }
}

function start(data) {
  loadPrefs(data);
  if ('speechSynthesis' in window) { Voice.pick(); try { speechSynthesis.addEventListener('voiceschanged', () => Voice.pick()); } catch (e) {} }
  renderToggles(); reset(false);
  requestAnimationFrame(frame);
}
// When the page is hosted somewhere that hot-reloads it, keep the viewer's settings across the reload.
const hot = window.claude && window.claude.hot;
try { hot && hot.snapshot && hot.snapshot(() => ({ prefs })); } catch (e) {}
if (hot && hot.ready) hot.ready(d => start(d || {})); else start((hot && hot.data) || {});
// Offline support on the site itself; skipped when the page is embedded in another page's frame.
try { if ('serviceWorker' in navigator && location.protocol === 'https:' && window.top === window) navigator.serviceWorker.register('sw.js').catch(() => {}); } catch (e) {}
})();
