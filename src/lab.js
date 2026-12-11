// Tube lab UI: N sections (1…64), per-section areas, end conditions, sources.
import { RATIOS, sectionLength } from './lab-dsp.js';
import { transfer, findPeaks, linspace } from './analytic.js';
import { resampleProfile, clamp } from './dsp.js';
import { areaProfile, ART_DEFAULT, PHONEMES } from './articulation.js';

const $ = (s) => document.querySelector(s);
const A_MIN = 0.01, A_MAX = 20;

const S = {
  n: 8, areas: new Float64Array(8).fill(4), ratioIdx: 1,
  rg: 0.9, lip: 'radiating', source: 'pulse', f0: 110, level: 1, damping: 0.0015, tension: 0.5,
  hold: false, keys: new Set(), range: 1,
};
let ctx = null, node = null, analyser = null, master = null, viz = { p: null, peak: 0, pmax: 1e-3 };
let dirty = true, structural = true;
const fsNow = () => (ctx ? ctx.sampleRate : 48000);
const ratio = () => RATIOS[S.ratioIdx];

// ── shapes ──────────────────────────────────────────────────────────────
function resizeAreas(old, n) {
  const out = new Float64Array(n);
  if (old.length === 1) return out.fill(old[0]);
  for (let i = 0; i < n; i++) {
    const x = clamp(((i + 0.5) / n) * old.length - 0.5, 0, old.length - 1), i0 = Math.min(Math.floor(x), old.length - 2), f = x - i0;
    out[i] = Math.exp((1 - f) * Math.log(old[i0]) + f * Math.log(old[i0 + 1]));
  }
  return out;
}
const PRESETS = {
  'uniform': (n) => new Float64Array(n).fill(4),
  'step 1→8': (n) => Float64Array.from({ length: n }, (_, i) => (i < n / 2 ? 1 : 8)),
  'step 8→1': (n) => Float64Array.from({ length: n }, (_, i) => (i < n / 2 ? 8 : 1)),
  'horn': (n) => Float64Array.from({ length: n }, (_, i) => Math.exp(Math.log(0.6) + (i / Math.max(1, n - 1)) * Math.log(16 / 0.6))),
  'cone': (n) => Float64Array.from({ length: n }, (_, i) => 0.5 + (19.5 * ((i + 1) / n) ** 2)),
  'bottle neck': (n) => Float64Array.from({ length: n }, (_, i) => (i >= 0.4 * n && i < 0.6 * n ? 0.3 : 10)),
  'alternating': (n) => Float64Array.from({ length: n }, (_, i) => (i % 2 ? 10 : 1)),
  'random': (n) => Float64Array.from({ length: n }, () => Math.exp(Math.log(0.3) + Math.random() * Math.log(14 / 0.3))),
  'vowel /a/': (n) => resampleProfile(areaProfile({ ...ART_DEFAULT, ...PHONEMES.a }), n),
  'vowel /i/': (n) => resampleProfile(areaProfile({ ...ART_DEFAULT, ...PHONEMES.i }), n),
};
for (const [name, f] of Object.entries(PRESETS)) {
  const b = document.createElement('button'); b.textContent = name;
  b.addEventListener('click', () => { S.areas = f(S.n); touch(); });
  $('#presets').appendChild(b);
}

// ── controls ─────────────────────────────────────────────────────────────
function touch(structure = false) { dirty = true; if (structure) structural = true; }
function setN(n) {
  n = clamp(Math.round(n), 1, 64);
  if (n === S.n) return;
  S.areas = resizeAreas(S.areas, n); S.n = n; $('#n').value = n; touch(true);
}
$('#n').addEventListener('input', (e) => setN(+e.target.value));
$('#minus').addEventListener('click', () => setN(S.n - 1));
$('#plus').addEventListener('click', () => setN(S.n + 1));
$('#n').value = S.n;

for (const [i, r] of RATIOS.entries()) {
  const o = document.createElement('option'); o.value = i; o.dataset.r = r; $('#dx').appendChild(o);
}
const refreshDx = () => [...$('#dx').options].forEach((o) => { o.textContent = `${sectionLength(fsNow(), RATIOS[o.value]).toFixed(2)} cm  (tick ${(fsNow() * RATIOS[o.value] / 1000).toFixed(1)} kHz)`; });
$('#dx').value = S.ratioIdx;
$('#dx').addEventListener('change', (e) => { S.ratioIdx = +e.target.value; touch(true); });

$('#source').addEventListener('change', (e) => { S.source = e.target.value; touch(); });
$('#lip').addEventListener('change', (e) => { S.lip = e.target.value; touch(); });
const rgFromPos = (t) => 1 - 2 * (t / 1000);
$('#rg').value = Math.round(((1 - S.rg) / 2) * 1000);
$('#rg').addEventListener('input', (e) => { S.rg = rgFromPos(+e.target.value); $('#rgout').textContent = S.rg.toFixed(2); touch(); });
$('#rgout').textContent = S.rg.toFixed(2);

const SLIDERS = [['f0', 'Pitch / click rate f₀', 30, 800, 'log', ' Hz'], ['level', 'Output level', 0.05, 8, 'log', '×'], ['damping', 'Loss per section', 0, 0.02, 'lin', ''], ['tension', 'Pulse tension (breathy → pressed)', 0, 1, 'lin', '']];
for (const [key, label, min, max, scale, unit] of SLIDERS) {
  const w = document.createElement('div'); w.className = 'slider';
  w.innerHTML = `<label>${label}</label><input type="range" min="0" max="1000"><output></output>`;
  const inp = w.querySelector('input'), out = w.querySelector('output');
  const to = (v) => (scale === 'log' ? Math.log(v / min) / Math.log(max / min) : (v - min) / (max - min));
  const from = (t) => (scale === 'log' ? min * Math.pow(max / min, t) : min + t * (max - min));
  const show = () => { const v = S[key]; out.textContent = (v >= 100 ? v.toFixed(0) : v >= 1 ? v.toFixed(2) : v.toFixed(4)) + unit; };
  inp.value = Math.round(to(S[key]) * 1000); show();
  inp.addEventListener('input', () => { S[key] = from(inp.value / 1000); show(); touch(); });
  $('#sliders').appendChild(w);
}
$('#range').addEventListener('change', (e) => { S.range = +e.target.value; });

const gateOn = () => S.hold || S.keys.size > 0;
$('#hold').addEventListener('click', (e) => { S.hold = !S.hold; e.target.classList.toggle('on', S.hold); touch(); ensureAudio(); });
$('#ping').addEventListener('click', ping);
async function ping() { await ensureAudio(); node.port.postMessage({ type: 'ping' }); }
addEventListener('keydown', (e) => {
  if (e.repeat || e.target.tagName === 'SELECT') return;
  if (e.code === 'Space') { e.preventDefault(); S.keys.add('space'); touch(); ensureAudio(); }
  else if (e.key.toLowerCase() === 'p') ping();
});
addEventListener('keyup', (e) => { if (e.code === 'Space') { S.keys.delete('space'); touch(); } });

// ── audio ────────────────────────────────────────────────────────────────
async function ensureAudio() {
  if (ctx) { if (ctx.state === 'suspended') await ctx.resume(); return; }
  ctx = new AudioContext({ latencyHint: 'interactive' });
  await ctx.audioWorklet.addModule('src/lab-processor.js');
  node = new AudioWorkletNode(ctx, 'lab', { numberOfInputs: 0, outputChannelCount: [1] });
  analyser = ctx.createAnalyser(); analyser.fftSize = 4096; analyser.smoothingTimeConstant = 0.6;
  master = ctx.createGain(); master.gain.value = +$('#vol').value;
  node.connect(analyser); analyser.connect(master); master.connect(ctx.destination);
  node.port.onmessage = (e) => { if (e.data.type === 'viz') { viz.p = e.data.p; viz.peak = e.data.peak; } };
  $('#start').textContent = '● Audio running'; $('#start').classList.remove('primary');
  refreshDx(); structural = true; dirty = true;
}
$('#start').addEventListener('click', ensureAudio);
$('#vol').addEventListener('input', (e) => { if (master) master.gain.value = +e.target.value; });
refreshDx();

function push() {
  if (!node) return;
  node.port.postMessage({ type: 'set', snap: false, params: { sections: S.n, ratio: ratio(), areas: Array.from(S.areas), rg: S.rg, lip: S.lip, source: S.source, f0: S.f0, level: S.level, damping: S.damping, tension: S.tension, gate: gateOn() } });
}

// ── tube canvas ──────────────────────────────────────────────────────────
const tube = $('#tube');
let geom = null;
function fit(cv) {
  const d = devicePixelRatio || 1, w = Math.round(cv.clientWidth * d), h = Math.round(cv.clientHeight * d);
  if (cv.width !== w || cv.height !== h) { cv.width = w; cv.height = h; }
  return cv.getContext('2d');
}
const warmCool = (v) => { const a = Math.min(1, Math.abs(v)); return v >= 0 ? `rgba(255,${Math.round(150 - 30 * a)},${Math.round(70 - 20 * a)},${0.25 + 0.7 * a})` : `rgba(70,${Math.round(160 + 10 * a)},255,${0.25 + 0.7 * a})`; };
const rOf = (a) => Math.sqrt(a / Math.PI);

function paint(e, last) {
  const g = geom; if (!g) return null;
  const r = tube.getBoundingClientRect();
  const px = (e.clientX - r.left) * (tube.width / r.width), py = (e.clientY - r.top) * (tube.height / r.height);
  const col = clamp(Math.floor((px - g.x0) / g.cw), 0, S.n - 1);
  const area = clamp(Math.PI * (Math.abs(py - g.cy) / g.s) ** 2, A_MIN, A_MAX);
  const from = last ?? col, lo = Math.min(from, col), hi = Math.max(from, col);
  if (e.shiftKey) S.areas.fill(area);
  else for (let i = lo; i <= hi; i++) S.areas[i] = area;
  touch();
  return col;
}
let painting = false, lastCol = null;
tube.addEventListener('pointerdown', (e) => { tube.setPointerCapture(e.pointerId); painting = true; lastCol = paint(e, null); });
tube.addEventListener('pointermove', (e) => { if (painting) lastCol = paint(e, lastCol); });
tube.addEventListener('pointerup', () => { painting = false; lastCol = null; });

function drawTube() {
  const c = fit(tube), W = tube.width, H = tube.height, d = devicePixelRatio || 1;
  c.clearRect(0, 0, W, H);
  const x0 = 28 * d, x1 = W - 28 * d, cw = (x1 - x0) / S.n, s = 48 * d, cy = 150 * d;
  geom = { x0, cw, s, cy };
  const pm = viz.p;
  if (pm) { let m = 0; for (const v of pm) m = Math.max(m, Math.abs(v)); viz.pmax = Math.max(viz.pmax * 0.995, m, 1e-4); }
  // guide rings for area scale
  c.strokeStyle = '#1e252e'; c.lineWidth = d; c.fillStyle = '#5c6773'; c.font = `${10 * d}px system-ui`;
  for (const a of [1, 4, 10, 20]) { const r = rOf(a) * s; c.beginPath(); c.moveTo(x0, cy - r); c.lineTo(x1, cy - r); c.stroke(); c.fillText(a + ' cm²', x1 - 40 * d, cy - r - 2 * d); }
  for (let i = 0; i < S.n; i++) {
    const r = rOf(S.areas[i]) * s, x = x0 + i * cw;
    const p = pm && pm.length === S.n ? Math.tanh((pm[i] / viz.pmax) * 1.8) : 0;
    c.fillStyle = warmCool(p); c.fillRect(x, cy - r, cw, 2 * r);
    c.strokeStyle = '#c9d1d9'; c.lineWidth = 1.5 * d; c.strokeRect(x, cy - r, cw, 2 * r);
    if (S.n <= 32) { c.fillStyle = '#5c6773'; c.textAlign = 'center'; c.fillText(String(i + 1), x + cw / 2, cy + 2.6 * s + 4 * d); c.textAlign = 'start'; }
  }
  // ends
  c.fillStyle = '#8b98a8'; c.font = `${11 * d}px system-ui`;
  c.fillText('glottis end', x0, 18 * d); c.textAlign = 'end'; c.fillText('lip end', x1, 18 * d); c.textAlign = 'start';
  // reflection-coefficient lane
  const ly = 300 * d, lh = 40 * d;
  c.strokeStyle = '#2a313c'; c.beginPath(); c.moveTo(x0, ly); c.lineTo(x1, ly); c.stroke();
  c.fillStyle = '#8b98a8'; c.fillText('r', 6 * d, ly + 4 * d); c.fillText('+1', 4 * d, ly - lh + 8 * d); c.fillText('−1', 4 * d, ly + lh);
  const bar = (x, r, col) => { c.fillStyle = col; const w = Math.max(3 * d, Math.min(cw * 0.5, 10 * d)); c.fillRect(x - w / 2, r >= 0 ? ly - r * lh : ly, w, Math.abs(r) * lh); };
  bar(x0, S.rg, '#58a6ff');
  for (let j = 1; j < S.n; j++) { const r = (S.areas[j - 1] - S.areas[j]) / (S.areas[j - 1] + S.areas[j]); bar(x0 + j * cw, r, '#56d364'); if (S.n <= 14) { c.fillStyle = '#8b98a8'; c.textAlign = 'center'; c.fillText(r.toFixed(2), x0 + j * cw, ly + (r >= 0 ? 14 : -8) * d + (r >= 0 ? 0 : -r * 0)); c.textAlign = 'start'; } }
  bar(x1, S.lip === 'matched' ? 0 : -1, '#ffa657');
}

// ── analysis ─────────────────────────────────────────────────────────────
let H = null, FREQS = null, peaks = [], lastKey = '', lastCalc = 0;
function updateAnalytic(now) {
  const key = `${S.n}|${S.ratioIdx}|${S.rg.toFixed(3)}|${S.lip}|${S.damping}|${S.range}|${Array.from(S.areas, (a) => a.toFixed(3)).join(',')}`;
  if (key === lastKey || now - lastCalc < 50) return;
  lastKey = key; lastCalc = now;
  const fi = fsNow() * ratio(), fmax = Math.min(fsNow() / 2 * S.range, fi / 2 * 0.995);
  FREQS = linspace(10, fmax, 1500);
  H = transfer(S.areas, FREQS, { fi, damping: S.damping, rg: S.rg, nasal: false, lip: S.lip });
  peaks = findPeaks(FREQS, H, 10, fmax, 8, 45);
  const dx = sectionLength(fsNow(), ratio());
  $('#info').innerHTML = `N = ${S.n} · Δx = ${dx.toFixed(2)} cm · length = ${(S.n * dx).toFixed(1)} cm · tick ${(fi / 1000).toFixed(1)} kHz<br>`
    + `resonances: ${peaks.length ? peaks.map((f) => (f >= 1000 ? (f / 1000).toFixed(2) + ' k' : Math.round(f))).join(' · ') : '—'} Hz<br>`
    + `uniform closed–open reference: f<sub>1</sub> = f<sub>tick</sub>/(4N) = ${(fi / (4 * S.n)).toFixed(0)} Hz`;
  $('#nlabel').textContent = `N = ${S.n}`; $('#nout').textContent = S.n;
}
function drawSpectrum() {
  const c = fit($('#spec')), W = c.canvas.width, Ht = c.canvas.height, d = devicePixelRatio || 1;
  c.clearRect(0, 0, W, Ht);
  const fmax = FREQS ? FREQS[FREQS.length - 1] : fsNow() / 2, X = (f) => (f / fmax) * W;
  c.strokeStyle = '#1e252e'; c.fillStyle = '#5c6773'; c.font = `${10 * d}px system-ui`; c.lineWidth = d;
  const step = fmax > 12000 ? 4000 : fmax > 3000 ? 1000 : 250;
  for (let f = 0; f <= fmax; f += step) { c.beginPath(); c.moveTo(X(f), 0); c.lineTo(X(f), Ht); c.stroke(); c.fillText(f >= 1000 ? f / 1000 + 'k' : f, X(f) + 3, Ht - 4); }
  if (analyser) {
    const buf = (drawSpectrum.buf ||= new Float32Array(analyser.frequencyBinCount)); analyser.getFloatFrequencyData(buf);
    const bw = ctx.sampleRate / analyser.fftSize; c.beginPath(); c.moveTo(0, Ht);
    for (let i = 0; i * bw <= fmax && i < buf.length; i++) c.lineTo(X(i * bw), Ht * (1 - clamp((buf[i] + 110) / 80, 0, 1)));
    c.lineTo(W, Ht); c.closePath(); c.fillStyle = 'rgba(139,152,168,.35)'; c.fill();
  }
  if (H) {
    const db = Array.from(H, (v) => 20 * Math.log10(v + 1e-30)); const mx = Math.max(...db);
    c.beginPath(); db.forEach((v, i) => { const y = Ht * (0.08 + 0.9 * clamp((mx - v) / 70, 0, 1)); i ? c.lineTo(X(FREQS[i]), y) : c.moveTo(X(FREQS[i]), y); });
    c.strokeStyle = '#ffa657'; c.lineWidth = 2 * d; c.stroke();
  }
}
function drawScope() {
  const c = fit($('#scope')), W = c.canvas.width, Ht = c.canvas.height, d = devicePixelRatio || 1;
  c.clearRect(0, 0, W, Ht); c.strokeStyle = '#1e252e'; c.lineWidth = d; c.beginPath(); c.moveTo(0, Ht / 2); c.lineTo(W, Ht / 2); c.stroke();
  if (!analyser) return;
  const buf = (drawScope.buf ||= new Float32Array(2048)); analyser.getFloatTimeDomainData(buf);
  let start = 0; for (let i = 1; i < 1024; i++) if (buf[i - 1] < 0 && buf[i] >= 0) { start = i; break; }
  c.beginPath(); for (let i = 0; i < 1024; i++) { const x = (i / 1024) * W, y = Ht / 2 - buf[start + i] * Ht * 0.45; i ? c.lineTo(x, y) : c.moveTo(x, y); }
  c.strokeStyle = '#58a6ff'; c.lineWidth = 1.5 * d; c.stroke();
  c.fillStyle = viz.peak > 0.98 ? '#ff7b72' : '#5c6773'; c.font = `${10 * d}px system-ui`; c.fillText(`peak ${viz.peak.toFixed(2)}${viz.peak > 0.98 ? ' (clipping: lower the level)' : ''}`, 6 * d, 12 * d);
}

function frame(now) {
  updateAnalytic(now);
  if (dirty || structural) { push(); dirty = structural = false; }
  drawTube(); drawSpectrum(); drawScope();
  requestAnimationFrame(frame);
}
$('#nout').textContent = S.n;
requestAnimationFrame(frame);
