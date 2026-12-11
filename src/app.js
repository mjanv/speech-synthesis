// UI: controls, canvases, audio plumbing.  The DSP lives in dsp.js / processor.js.
import { PROFILE_N, VELUM_X, NASAL_LENGTH_CM, internalRate, sectionCount, resampleProfile, glottalShape, glottalFlow, nasalArea, clamp } from './dsp.js';
import { transfer, findPeaks, linspace } from './analytic.js';
import { ART_DEFAULT, areaProfile, mixVowel, VOWEL_MIX, PHONEMES, makeSequence } from './articulation.js';

const $ = (s) => document.querySelector(s);

// ── state ────────────────────────────────────────────────────────────────
const state = {
  art: { ...ART_DEFAULT },
  src: { f0: 120, loudness: 0.8, voicing: 1, tension: 0.5, aspiration: 0, frication: 0, vibrato: 0.25, damping: 0.0015, length: 17.5 },
  gates: new Set(), hold: false,
  free: null,                         // freehand profile (Float64Array) or null
  seq: null, seqT0: 0, seqEff: null,
  octave: 0, lastVowel: 'a', padPos: null,
};
const viz = { oral: null, nasal: null, pmax: 1e-3 };
let ctx = null, node = null, analyser = null, master = null;
window.__debug = { get analyser() { return analyser; }, get ctx() { return ctx; } };

const currentProfile = () => state.free ?? areaProfile(state.art);

// ── sliders ──────────────────────────────────────────────────────────────
const ART_SLIDERS = [
  ['tbx', 'Tongue body position (back → front)', 0.2, 0.85, 'lin', ''],
  ['tba', 'Tongue body constriction', 0.05, 8, 'log', ' cm²'],
  ['jaw', 'Jaw opening', 0, 1, 'lin', ''],
  ['lips', 'Lip opening', 0.004, 8, 'log', ' cm²'],
  ['ttx', 'Tongue tip position', 0.8, 0.98, 'lin', ''],
  ['tta', 'Tongue tip constriction', 0.004, 8, 'log', ' cm²'],
  ['velum', 'Velum port (nasal)', 0, 1.6, 'lin', ' cm²'],
];
const SRC_SLIDERS = [
  ['f0', 'Pitch f₀', 60, 500, 'log', ' Hz'],
  ['loudness', 'Lung pressure / loudness', 0, 1, 'lin', ''],
  ['voicing', 'Voicing (glottal pulses)', 0, 1, 'lin', ''],
  ['tension', 'Tension (breathy → pressed)', 0, 1, 'lin', ''],
  ['aspiration', 'Aspiration noise (whisper)', 0, 1, 'lin', ''],
  ['frication', 'Frication gain (air through constriction)', 0, 1, 'lin', ''],
  ['vibrato', 'Vibrato', 0, 1, 'lin', ''],
  ['damping', 'Wall loss per section', 0, 0.01, 'lin', ''],
  ['length', 'Tract length', 12, 22, 'lin', ' cm'],
];
const sliders = [];

function makeSlider(host, bag, [key, label, min, max, scale, unit]) {
  const wrap = document.createElement('div');
  wrap.className = 'slider';
  const toPos = (v) => (scale === 'log' ? Math.log(v / min) / Math.log(max / min) : (v - min) / (max - min));
  const fromPos = (t) => (scale === 'log' ? min * Math.pow(max / min, t) : min + t * (max - min));
  wrap.innerHTML = `<label>${label}</label><input type="range" min="0" max="1000" step="1"><output></output>`;
  const input = wrap.querySelector('input'), out = wrap.querySelector('output');
  const fmt = (v) => (Math.abs(v) >= 100 ? v.toFixed(0) : Math.abs(v) >= 1 ? v.toFixed(2) : v.toFixed(v < 0.01 && v !== 0 ? 4 : 3)) + unit;
  const update = () => { const v = state[bag][key]; input.value = Math.round(toPos(v) * 1000); out.textContent = fmt(v); };
  input.addEventListener('input', () => {
    state[bag][key] = fromPos(input.value / 1000);
    if (bag === 'art') state.free = null;
    stopSequence();
    out.textContent = fmt(state[bag][key]);
    update();
  });
  host.appendChild(wrap);
  sliders.push(update);
  update();
}
ART_SLIDERS.forEach((d) => makeSlider($('#artSliders'), 'art', d));
SRC_SLIDERS.forEach((d) => makeSlider($('#srcSliders'), 'src', d));
const refreshSliders = () => sliders.forEach((u) => u());

function applyPhonemeParams(p) {
  for (const k of ['tbx', 'tba', 'jaw', 'lips', 'ttx', 'tta', 'velum']) if (p[k] !== undefined) state.art[k] = p[k];
  for (const k of ['voicing', 'tension', 'aspiration', 'frication']) if (p[k] !== undefined) state.src[k] = p[k];
  state.free = null;
}

// ── gating / keyboard ────────────────────────────────────────────────────
const gate = (id, on) => { on ? state.gates.add(id) : state.gates.delete(id); };

const PIANO = { a: 0, w: 1, s: 2, e: 3, d: 4, f: 5, t: 6, g: 7, y: 8, h: 9, u: 10, j: 11, k: 12, o: 13, l: 14 };
addEventListener('keydown', (e) => {
  if (e.target.tagName === 'INPUT' && e.target.type === 'text') return;
  if (e.repeat) return;
  if (e.code === 'Space') { e.preventDefault(); gate('space', true); }
  else if (e.key === 'ArrowUp') { state.octave = Math.min(2, state.octave + 1); }
  else if (e.key === 'ArrowDown') { state.octave = Math.max(-1, state.octave - 1); }
  else if (!e.metaKey && !e.ctrlKey && e.key.toLowerCase() in PIANO) {
    state.src.f0 = 130.81 * Math.pow(2, (PIANO[e.key.toLowerCase()] + 12 * state.octave) / 12);
    stopSequence(); gate('key:' + e.key.toLowerCase(), true); refreshSliders();
  }
});
addEventListener('keyup', (e) => {
  if (e.code === 'Space') gate('space', false);
  else gate('key:' + e.key.toLowerCase(), false);
});
$('#hold').addEventListener('click', (e) => { state.hold = !state.hold; e.target.classList.toggle('on', state.hold); });

// ── vowel pad ────────────────────────────────────────────────────────────
const pad = $('#pad');
const TRI = { i: [0.12, 0.12], u: [0.88, 0.12], a: [0.5, 0.9] };
const baryToXY = (w) => [0, 1].map((k) => w[0] * TRI.i[k] + w[1] * TRI.u[k] + w[2] * TRI.a[k]);
function xyToBary(x, y) {
  const [x1, y1] = TRI.i, [x2, y2] = TRI.u, [x3, y3] = TRI.a;
  const d = (y2 - y3) * (x1 - x3) + (x3 - x2) * (y1 - y3);
  let wi = ((y2 - y3) * (x - x3) + (x3 - x2) * (y - y3)) / d;
  let wu = ((y3 - y1) * (x - x3) + (x1 - x3) * (y - y3)) / d;
  let wa = 1 - wi - wu;
  wi = Math.max(0, wi); wu = Math.max(0, wu); wa = Math.max(0, wa);
  const s = wi + wu + wa;
  return [wi / s, wu / s, wa / s];
}
function padMove(e) {
  const r = pad.getBoundingClientRect();
  const w = xyToBary((e.clientX - r.left) / r.width, (e.clientY - r.top) / r.height);
  state.padPos = baryToXY(w);
  Object.assign(state.art, mixVowel(...w), { tta: 8, velum: state.art.velum });
  state.free = null; stopSequence(); refreshSliders();
}
pad.addEventListener('pointerdown', (e) => { pad.setPointerCapture(e.pointerId); applyPhonemeParams({ voicing: 1, aspiration: 0, frication: 0 }); padMove(e); gate('pad', true); });
pad.addEventListener('pointermove', (e) => { if (state.gates.has('pad')) padMove(e); });
pad.addEventListener('pointerup', () => gate('pad', false));
pad.addEventListener('pointercancel', () => gate('pad', false));

// ── freehand tract sculpting ─────────────────────────────────────────────
const tract = $('#tract');
let tractGeom = null;
function tractEdit(e) {
  const g = tractGeom; if (!g) return;
  const r = tract.getBoundingClientRect();
  const px = (e.clientX - r.left) * (tract.width / r.width), py = (e.clientY - r.top) * (tract.height / r.height);
  const xn = clamp((px - g.x0) / (g.s * state.src.length), 0, 1);
  const rad = clamp(Math.abs(py - g.cy) / g.s, 0.04, 2.4);
  const target = Math.max(0.002, Math.PI * rad * rad);
  if (!state.free) state.free = Float64Array.from(currentProfile());
  for (let k = 0; k < PROFILE_N; k++) {
    const w = Math.exp(-0.5 * ((k / (PROFILE_N - 1) - xn) / 0.04) ** 2);
    state.free[k] = Math.exp(Math.log(state.free[k]) + w * (Math.log(target) - Math.log(state.free[k])));
  }
  stopSequence();
}
tract.addEventListener('pointerdown', (e) => { tract.setPointerCapture(e.pointerId); tractEdit(e); gate('tract', true); });
tract.addEventListener('pointermove', (e) => { if (state.gates.has('tract')) tractEdit(e); });
tract.addEventListener('pointerup', () => gate('tract', false));
tract.addEventListener('pointercancel', () => gate('tract', false));

// ── sequencer ────────────────────────────────────────────────────────────
function stopSequence() { state.seq = null; state.seqEff = null; }
function say(text) {
  const seq = makeSequence(text, state.src.f0);
  if (!seq.duration || seq.duration < 0.3) return;
  state.seq = seq; state.seqT0 = performance.now(); state.free = null;
  ensureAudio();
}
$('#sayBtn').addEventListener('click', () => say($('#say').value));
$('#say').addEventListener('keydown', (e) => { if (e.key === 'Enter') say($('#say').value); });
const WORDS = {
  hello: "h e' l o", mama: "m a' m a", wow: "w a' w", yes: "y E' s", no: "n o'", banana: "b @ n a' n @",
  'ah-oh': "a' _ o", 'pa-ta-ka': 'p a t a k a', shush: "S u' S", zebra: "z i' b r @", hey: "h e'", 'my way': "m a' y _ w e' y",
  'oh no': "o' _ n o'", yay: "y e' a'", mmm: "m @ m", 'sing': "s i' N",
};
for (const [label, text] of Object.entries(WORDS)) {
  const b = document.createElement('button'); b.textContent = label;
  b.addEventListener('click', () => { $('#say').value = text; say(text); });
  $('#words').appendChild(b);
}
for (const c of ['m', 'n', 'p', 'b', 't', 'd', 'k', 'g', 's', 'z', 'S', 'f', 'v', 'l', 'r', 'w', 'y', 'h']) {
  const b = document.createElement('button'); b.textContent = c;
  b.addEventListener('click', () => say(`${c} ${state.lastVowel}'`));
  $('#cons').appendChild(b);
}
for (const v of ['a', 'e', 'i', 'o', 'u', 'E', 'O']) {
  const b = document.createElement('button'); b.textContent = v;
  b.addEventListener('pointerdown', () => {
    state.lastVowel = v; stopSequence(); applyPhonemeParams({ ...PHONEMES[v], velum: 0 }); refreshSliders();
    state.padPos = baryToXY(VOWEL_MIX[v]); gate('btn' + v, true);
    const up = () => { gate('btn' + v, false); removeEventListener('pointerup', up); };
    addEventListener('pointerup', up);
  });
  $('#cons').appendChild(b);
}

// ── audio ────────────────────────────────────────────────────────────────
async function ensureAudio() {
  if (ctx) { if (ctx.state === 'suspended') ctx.resume(); return; }
  ctx = new AudioContext({ latencyHint: 'interactive' });
  await ctx.audioWorklet.addModule('src/processor.js');
  node = new AudioWorkletNode(ctx, 'voice', { numberOfInputs: 0, outputChannelCount: [1] });
  analyser = ctx.createAnalyser();
  analyser.fftSize = 4096; analyser.smoothingTimeConstant = 0.6;
  master = ctx.createGain(); master.gain.value = +$('#vol').value;
  node.connect(analyser); analyser.connect(master); master.connect(ctx.destination);
  node.port.onmessage = (e) => { if (e.data.type === 'viz') { viz.oral = e.data.oral; viz.nasal = e.data.nasal; viz.jv = e.data.jv; } };
  $('#start').textContent = '● Audio running'; $('#start').classList.remove('primary');
}
$('#start').addEventListener('click', ensureAudio);
$('#vol').addEventListener('input', (e) => { if (master) master.gain.value = +e.target.value; });
addEventListener('pointerdown', () => { if (!ctx) ensureAudio(); }, { once: true });

function sendParams(eff) {
  if (!node) return;
  node.port.postMessage({
    type: 'set',
    params: {
      f0: eff.f0, pressure: eff.pressure, voicing: eff.voicing, tension: eff.tension, aspiration: eff.aspiration,
      frication: eff.frication, velum: eff.velum, vibrato: state.src.vibrato, damping: state.src.damping,
      length: state.src.length, profile: Float64Array.from(eff.profile),
    },
  });
}

// ── canvases ─────────────────────────────────────────────────────────────
function fit(cv) {
  const dpr = devicePixelRatio || 1, w = Math.round(cv.clientWidth * dpr), h = Math.round(cv.clientHeight * dpr);
  if (cv.width !== w || cv.height !== h) { cv.width = w; cv.height = h; }
  return cv.getContext('2d');
}
const warmCool = (v) => {            // v ∈ [−1, 1] → colour
  const a = Math.min(1, Math.abs(v));
  return v >= 0 ? `rgba(255,${Math.round(150 - 30 * a)},${Math.round(70 - 20 * a)},${0.25 + 0.7 * a})`
                : `rgba(70,${Math.round(150 + 10 * a)},255,${0.25 + 0.7 * a})`;
};

function drawTract(profile, velum) {
  const ctx2 = fit(tract), W = tract.width, H = tract.height;
  ctx2.clearRect(0, 0, W, H);
  const L = state.src.length, dpr = devicePixelRatio || 1;
  const x0 = 28 * dpr;
  const s = Math.min((W - 2 * x0) / (1.1 * L), H / 8.2);
  const cy = H - 3.0 * s;
  tractGeom = { x0, s, cy };
  const rOf = (A) => Math.sqrt(A / Math.PI) * s;
  const px = (xn) => x0 + xn * L * s;

  // pressure scaling
  if (viz.oral) {
    let m = 0; for (const v of viz.oral) m = Math.max(m, Math.abs(v));
    viz.pmax = Math.max(viz.pmax * 0.995, m, 1e-4);
  }
  const press = (arr, xn) => (arr ? Math.tanh((arr[Math.min(arr.length - 1, Math.floor(xn * arr.length))] / viz.pmax) * 1.8) : 0);

  // oral tube
  for (let k = 0; k < PROFILE_N - 1; k++) {
    const xn = k / (PROFILE_N - 1), r = rOf(profile[k]);
    ctx2.fillStyle = warmCool(press(viz.oral, xn));
    ctx2.fillRect(px(xn), cy - r, (px(1) - px(0)) / (PROFILE_N - 1) + 1, 2 * r);
  }
  ctx2.lineWidth = 2 * dpr; ctx2.strokeStyle = '#c9d1d9'; ctx2.lineJoin = 'round';
  for (const sign of [-1, 1]) {
    ctx2.beginPath();
    for (let k = 0; k < PROFILE_N; k++) { const xn = k / (PROFILE_N - 1); const y = cy + sign * rOf(profile[k]); k ? ctx2.lineTo(px(xn), y) : ctx2.moveTo(px(xn), y); }
    ctx2.stroke();
  }
  // glottis / lips marks, ruler
  ctx2.fillStyle = '#8b98a8'; ctx2.font = `${11 * dpr}px system-ui`;
  ctx2.fillText('glottis', x0 - 22 * dpr, cy + 2.5 * s + 14 * dpr);
  ctx2.fillText('lips', px(1) - 10 * dpr, cy + 2.5 * s + 14 * dpr);
  ctx2.strokeStyle = '#2a313c'; ctx2.lineWidth = dpr;
  for (let cm = 0; cm <= L; cm += 2) { ctx2.beginPath(); ctx2.moveTo(x0 + cm * s, cy + 2.5 * s); ctx2.lineTo(x0 + cm * s, cy + 2.5 * s + 6 * dpr); ctx2.stroke(); }

  // nasal branch above, from the velum
  const Ln = (NASAL_LENGTH_CM * L) / 17.5, xv = VELUM_X * L;
  const ny = cy - 3.9 * s, m = 30;
  for (let k = 0; k < m; k++) {
    const t = k / (m - 1), A = k === 0 ? Math.max(velum, 0.02) : nasalArea(t);
    const r = rOf(A) * 0.9;
    ctx2.fillStyle = warmCool(press(viz.nasal, t));
    ctx2.fillRect(x0 + (xv + t * Ln) * s, ny - r, (Ln * s) / m + 1, 2 * r);
  }
  ctx2.strokeStyle = '#c9d1d9'; ctx2.lineWidth = 2 * dpr;
  for (const sign of [-1, 1]) {
    ctx2.beginPath();
    for (let k = 1; k < m; k++) { const t = k / (m - 1); const y = ny + sign * rOf(nasalArea(t)) * 0.9; k > 1 ? ctx2.lineTo(x0 + (xv + t * Ln) * s, y) : ctx2.moveTo(x0 + (xv + t * Ln) * s, y); }
    ctx2.stroke();
  }
  // velopharyngeal port (connector)
  const pw = Math.max(1.5 * dpr, 2 * rOf(velum) * 0.7);
  const xvp = x0 + xv * s;
  ctx2.fillStyle = velum > 0.03 ? 'rgba(86,211,100,.85)' : '#3a424d';
  ctx2.fillRect(xvp - pw / 2, ny + rOf(nasalArea(0.1)) * 0.9, pw, cy - rOf(profile[Math.round(VELUM_X * (PROFILE_N - 1))]) - ny - rOf(nasalArea(0.1)) * 0.9);
  ctx2.fillStyle = '#8b98a8';
  ctx2.fillText('nasal tract', x0 + (xv + Ln * 0.5) * s - 25 * dpr, ny - 1.6 * s);
  ctx2.fillText('velum', xvp + 4 * dpr, ny + 1.4 * s);
}

// analytic transfer function cache
const FREQS = linspace(40, 6000, 700);
let H = null, peaks = [], lastKey = '', lastCalc = 0;
function updateAnalytic(profile, velum, now) {
  const key = profile.join(',').slice(0, 400) + state.src.length + velum.toFixed(2) + state.src.damping;
  if (key === lastKey || now - lastCalc < 60) return;
  lastKey = key; lastCalc = now;
  const fi = internalRate(ctx ? ctx.sampleRate : 48000);
  const n = sectionCount(state.src.length, fi);
  H = transfer(resampleProfile(profile, n), FREQS, { fi, damping: state.src.damping, rg: 0.85, port: velum, nasal: velum > 0.03 });
  peaks = findPeaks(FREQS, H, 150, 5500, 5);
  $('#formants').textContent = peaks.slice(0, 4).map((f, i) => `F${i + 1} ${Math.round(f)}`).join('   ');
}

function drawSpectrum() {
  const c = fit($('#spec')), W = c.canvas.width, Ht = c.canvas.height, dpr = devicePixelRatio || 1;
  c.clearRect(0, 0, W, Ht);
  const fmax = 6000, X = (f) => (f / fmax) * W;
  c.strokeStyle = '#1e252e'; c.lineWidth = dpr; c.fillStyle = '#5c6773'; c.font = `${10 * dpr}px system-ui`;
  for (let f = 0; f <= fmax; f += 1000) { c.beginPath(); c.moveTo(X(f), 0); c.lineTo(X(f), Ht); c.stroke(); c.fillText(f / 1000 + 'k', X(f) + 3, Ht - 4); }
  if (analyser) {
    const buf = (drawSpectrum.buf ||= new Float32Array(analyser.frequencyBinCount));
    analyser.getFloatFrequencyData(buf);
    const bw = ctx.sampleRate / analyser.fftSize;
    c.beginPath(); c.moveTo(0, Ht);
    for (let i = 0; i * bw < fmax; i++) c.lineTo(X(i * bw), Ht * (1 - clamp((buf[i] + 110) / 80, 0, 1)));
    c.lineTo(W, Ht); c.closePath(); c.fillStyle = 'rgba(139,152,168,.35)'; c.fill();
  }
  if (H) {
    let mx = -1e9; const db = Array.from(H, (v) => 20 * Math.log10(v + 1e-30));
    for (const v of db) mx = Math.max(mx, v);
    c.beginPath();
    db.forEach((v, i) => { const y = Ht * (0.08 + 0.9 * clamp((mx - v) / 60, 0, 1)); i ? c.lineTo(X(FREQS[i]), y) : c.moveTo(X(FREQS[i]), y); });
    c.strokeStyle = '#ffa657'; c.lineWidth = 2 * dpr; c.stroke();
    c.fillStyle = '#ffa657';
    peaks.slice(0, 4).forEach((f, i) => c.fillText('F' + (i + 1), X(f) - 6 * dpr, 12 * dpr));
  }
}

function drawScope() {
  const c = fit($('#scope')), W = c.canvas.width, Ht = c.canvas.height, dpr = devicePixelRatio || 1;
  c.clearRect(0, 0, W, Ht);
  c.strokeStyle = '#1e252e'; c.lineWidth = dpr; c.beginPath(); c.moveTo(0, Ht / 2); c.lineTo(W, Ht / 2); c.stroke();
  if (!analyser) return;
  const buf = (drawScope.buf ||= new Float32Array(2048));
  analyser.getFloatTimeDomainData(buf);
  let start = 0; for (let i = 1; i < 1024; i++) if (buf[i - 1] < 0 && buf[i] >= 0) { start = i; break; }
  c.beginPath();
  for (let i = 0; i < 1024; i++) { const x = (i / 1024) * W, y = Ht / 2 - buf[start + i] * Ht * 0.45 * 2.2; i ? c.lineTo(x, y) : c.moveTo(x, y); }
  c.strokeStyle = '#58a6ff'; c.lineWidth = 1.5 * dpr; c.stroke();
}

function drawGlottis(eff) {
  const c = fit($('#glot')), W = c.canvas.width, Ht = c.canvas.height, dpr = devicePixelRatio || 1;
  c.clearRect(0, 0, W, Ht);
  const { tp, tn } = glottalShape(eff.tension), N = 400;
  const g = Array.from({ length: 2 * N }, (_, i) => glottalFlow((i / N) % 1, tp, tn) * eff.voicing);
  c.strokeStyle = '#58a6ff'; c.lineWidth = 2 * dpr; c.beginPath();
  g.forEach((v, i) => { const x = (i / (2 * N)) * W, y = Ht * 0.45 - v * Ht * 0.32; i ? c.lineTo(x, y) : c.moveTo(x, y); });
  c.stroke();
  c.strokeStyle = '#ffa657'; c.beginPath();
  g.forEach((v, i) => { const d = i ? (v - g[i - 1]) * N * 0.045 : 0; const x = (i / (2 * N)) * W, y = Ht * 0.8 - d * Ht * 0.25; i ? c.lineTo(x, y) : c.moveTo(x, y); });
  c.stroke();
  c.fillStyle = '#5c6773'; c.font = `${10 * dpr}px system-ui`;
  c.fillText('U_g', 4, 12 * dpr); c.fillText('dU_g/dt', 4, Ht - 6 * dpr);
}

function drawPad() {
  const c = fit(pad), W = pad.width, Ht = pad.height, dpr = devicePixelRatio || 1;
  c.clearRect(0, 0, W, Ht);
  const P = (p) => [p[0] * W, p[1] * Ht];
  c.beginPath(); [TRI.i, TRI.u, TRI.a].forEach((p, i) => { const [x, y] = P(p); i ? c.lineTo(x, y) : c.moveTo(x, y); }); c.closePath();
  c.fillStyle = 'rgba(88,166,255,.08)'; c.fill(); c.strokeStyle = '#2a313c'; c.lineWidth = 2 * dpr; c.stroke();
  c.font = `${16 * dpr}px system-ui`; c.textAlign = 'center'; c.textBaseline = 'middle';
  for (const [v, w] of Object.entries(VOWEL_MIX)) {
    const [x, y] = P(baryToXY(w)); c.fillStyle = '#c9d1d9'; c.fillText(v, x, y);
  }
  if (state.padPos) { const [x, y] = P(state.padPos); c.beginPath(); c.arc(x, y, 9 * dpr, 0, 7); c.strokeStyle = '#ffa657'; c.lineWidth = 2 * dpr; c.stroke(); }
  c.textAlign = 'start'; c.textBaseline = 'alphabetic';
}

// ── main loop ────────────────────────────────────────────────────────────
function frame(now) {
  let eff = { f0: state.src.f0, pressure: 0, voicing: state.src.voicing, tension: state.src.tension, aspiration: state.src.aspiration, frication: state.src.frication, velum: state.art.velum };
  if (state.seq) {
    const t = (now - state.seqT0) / 1000;
    if (t >= state.seq.duration) { if ($('#loop').checked) state.seqT0 = now; else stopSequence(); }
    if (state.seq) {
      const p = state.seq.at(((now - state.seqT0) / 1000));
      applyPhonemeParams(p); state.seqEff = p;
      Object.assign(eff, { f0: p.f0, pressure: p.pressure * state.src.loudness, voicing: p.voicing, tension: p.tension ?? eff.tension, aspiration: p.aspiration, frication: p.frication, velum: p.velum });
      refreshSliders();
    }
  } else if (state.gates.size > 0 || state.hold) eff.pressure = state.src.loudness;

  eff.profile = currentProfile();
  state.free ? ($('#mode').textContent = 'freehand shape — move a slider or use the vowel pad to return to the articulators', $('#mode').classList.add('free'))
             : ($('#mode').textContent = 'drag on the tube to sculpt it · sliders and vowel pad drive the articulators', $('#mode').classList.remove('free'));
  sendParams(eff);
  updateAnalytic(eff.profile, eff.velum, now);
  drawTract(eff.profile, eff.velum);
  drawSpectrum(); drawScope(); drawGlottis(eff); drawPad();
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
