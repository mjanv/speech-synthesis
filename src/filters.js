// "The tube as a digital filter": lattice, impulse response, poles, Levinson, LPC.
import { kOf, areasFromK, stepUp, allPoleResponse, polyRoots, Lattice, levinson, autocorr, sampleRateOf } from './filters-core.js';
import { Voice, resampleProfile, clamp } from './dsp.js';
import { areaProfile, ART_DEFAULT, PHONEMES } from './articulation.js';

const $ = (s) => document.querySelector(s);
const OM = Array.from({ length: 600 }, (_, i) => 0.001 + (i / 599) * (Math.PI - 0.002));

// ── state ────────────────────────────────────────────────────────────────
const S = { scene: 0, playing: true, N: 6, rg: 0.9, shape: 'vowel /a/', areas: [], speed: 2, vowel: 'a' };
let k = [], polys = [], a = [], roots = [], resp = [], lattice = null, h = [], n = 0, acc = 0;
let omega = 0, stepM = 0, lpc = null;
const fs = () => sampleRateOf(S.N);
const hz = (w) => (w * fs()) / (2 * Math.PI);

const SHAPES = {
  'uniform': (N) => new Array(N).fill(4),
  'step narrow → wide': (N) => Array.from({ length: N }, (_, i) => (i < N / 2 ? 1 : 5)),
  'vowel /a/': (N) => Array.from(resampleProfile(areaProfile({ ...ART_DEFAULT, ...PHONEMES.a }), N)),
  'vowel /i/': (N) => Array.from(resampleProfile(areaProfile({ ...ART_DEFAULT, ...PHONEMES.i }), N)),
  'vowel /u/': (N) => Array.from(resampleProfile(areaProfile({ ...ART_DEFAULT, ...PHONEMES.u }), N)),
  'random': (N) => Array.from({ length: N }, () => Math.exp(Math.log(0.4) + Math.random() * Math.log(8 / 0.4))),
};
for (const name of Object.keys(SHAPES)) { const o = document.createElement('option'); o.value = o.textContent = name; $('#shape').appendChild(o); }

function rebuild(resetSignal = false) {
  k = kOf(S.areas, S.rg);
  polys = stepUp(k); a = polys[polys.length - 1];
  roots = polyRoots(a);
  resp = allPoleResponse(a, OM);
  if (!lattice || lattice.N !== S.N || resetSignal) { lattice = new Lattice(k); h = []; n = 0; }
  else lattice.k = k.slice();
}
function setShape(name) { S.shape = name; S.areas = SHAPES[name](S.N); rebuild(true); refresh(); }
function impulse() { lattice = new Lattice(k); h = []; n = 0; acc = 0; }

// ── scenes ───────────────────────────────────────────────────────────────
const SCENES = [
  {
    title: 'The tube is a lattice filter', speed: { lbl: 'Samples per second', min: 0.3, max: 60, v: 1.2 },
    html: `<h3>1 · The tube is a lattice filter</h3>
      <p>Cut the tube into N sections so that a sound wave needs exactly <b>one sample</b> for a round trip through a section. Each section becomes a delay z⁻¹, each change of width a <b>reflection coefficient</b> k<sub>m</sub>. The result is the classic <b>all-pole lattice</b>:</p>
      <p style="font-family:ui-monospace,monospace;color:var(--warm);font-size:12.5px">f<sub>m−1</sub>[n] = f<sub>m</sub>[n] − k<sub>m</sub>·g<sub>m−1</sub>[n−1]<br>g<sub>m</sub>[n] = k<sub>m</sub>·f<sub>m−1</sub>[n] + g<sub>m−1</sub>[n−1]</p>
      <p>The input enters at the <b>glottis</b> (left), the output y = f₀ leaves at the <b>lips</b> (right). Top rail: forward path; bottom rail: the echoes going back, one sample late. One impulse goes in; watch every node and the output <b>impulse response</b> h[n] grow below.</p>
      <p>k<sub>m</sub> = −(A<sub>i</sub> − A<sub>i+1</sub>)/(A<sub>i</sub> + A<sub>i+1</sub>) for the junctions; the last stage is the glottis, k<sub>N</sub> = r<sub>g</sub>.</p>
      <p><b>Why no z⁻¹ on the top rail?</b> In the tube a wave takes ½ sample to cross a section forward and ½ back. Only the round trip matters for the echoes, so the whole z⁻¹ is put on the return rail; the forward halves add up to a pure delay z<sup>−N/2</sup> at the output, which changes no spectrum and is dropped (H = G·z<sup>−N/2</sup>/A(z), theory §7.5). That is why h[0] = 1: the impulse reaches y at once.</p>
      <div class="try">Try: <i>step ▸</i> one sample at a time; change a bar in the tube editor and press <i>impulse</i>.</div>`,
  },
  {
    title: 'Impulse response ↔ frequency response', speed: { lbl: 'Samples per second', min: 2, max: 600, v: 40 },
    html: `<h3>2 · Impulse response ↔ frequency response</h3>
      <p>The impulse response h[n] is the <b>ringing</b> of the tube: echoes bouncing between the junctions, slowly losing energy through the open lips and the glottis.</p>
      <p>Its Fourier transform is the frequency response. Below, the white curve is the DFT of the samples received <i>so far</i>; the orange curve is 1/|A(e<sup>jω</sup>)| from the polynomial. With few samples the DFT is blurred (short window ⇒ poor resolution); as the ringing is recorded, it converges to the orange curve — its peaks are the <b>formants</b>.</p>
      <p>Sampling rate: one round trip per sample gives f<sub>s</sub> = N·c / 2L. With N sections only N/2 resonances fit below f<sub>s</sub>/2 — the origin of the LPC rule of thumb <i>order ≈ f<sub>s</sub> / 1 kHz</i>.</p>
      <div class="try">Try: lower r<sub>g</sub>: the ringing dies faster and the peaks widen. Raise N: f<sub>s</sub> grows and more formants appear.</div>`,
  },
  {
    title: 'Poles, and the response they draw', speed: { lbl: 'Turns per minute', min: 0.5, max: 30, v: 5 },
    html: `<h3>3 · Poles, and the response they draw</h3>
      <p>The filter is H(z) = 1/A<sub>N</sub>(z): N poles, no zeros (except at the origin). Each resonance of the tube is a <b>pair of complex-conjugate poles</b> (×). Their angle is the formant frequency, ω = 2πF/f<sub>s</sub>.</p>
      <p>Geometric reading: evaluate H on the unit circle at e<sup>jω</sup> (the moving point). Then</p>
      <p style="text-align:center;font-family:ui-monospace,monospace;color:var(--warm)">|H(e<sup>jω</sup>)| = 1 / (d₁·d₂·…·d<sub>N</sub>)</p>
      <p>where d<sub>i</sub> are the distances to the poles (the lines). When the point passes close to a pole, one distance becomes tiny and the response peaks: a formant.</p>
      <div class="try">Try: drag bars in the tube editor and watch the poles move; pick /a/, /i/, /u/.</div>`,
  },
  {
    title: 'Pole radius = bandwidth, |k| < 1 = stability', speed: { lbl: 'Turns per minute', min: 0.5, max: 30, v: 4 },
    html: `<h3>4 · Pole radius = bandwidth, |k| &lt; 1 = stability</h3>
      <p>How close a pole is to the unit circle sets how long the tube rings and how narrow the formant is. For a pole of radius r the impulse response decays as rⁿ and the bandwidth is</p>
      <p style="text-align:center;font-family:ui-monospace,monospace;color:var(--warm)">B = −ln(r) · f<sub>s</sub> / π</p>
      <p>In this lossless tube all the loss is at the two ends: radiation at the lips is ideal (r = −1, no loss) so only the glottis, through r<sub>g</sub>, removes energy. With r<sub>g</sub> → 1 the poles reach the unit circle: infinitely sharp formants, a tube that rings forever.</p>
      <p><b>Stability for free.</b> Positive areas give |k<sub>m</sub>| &lt; 1, and a lattice with every |k<sub>m</sub>| &lt; 1 has all its poles inside the unit circle (Schur–Cohn). A physical tube cannot be an unstable filter.</p>
      <div class="try">Try: move r<sub>g</sub> from 0.3 to 0.999 and read the bandwidths next to the poles.</div>`,
  },
  {
    title: 'Levinson: one section = one order', speed: { lbl: 'Seconds per step', min: 0.4, max: 5, v: 1.6 },
    html: `<h3>5 · Levinson step-up: one section = one order</h3>
      <p>The polynomial is built section by section, starting at the lips:</p>
      <p style="text-align:center;font-family:ui-monospace,monospace;color:var(--warm)">A₀ = 1,&nbsp;&nbsp; A<sub>m</sub>(z) = A<sub>m−1</sub>(z) + k<sub>m</sub> z⁻¹ Ã<sub>m−1</sub>(z)</p>
      <p>where Ã is the polynomial with reversed coefficients. Each step adds one reflection coefficient — one more junction of the tube — and raises the order by one. The bars show the coefficients a<sub>0</sub>…a<sub>m</sub> of the direct form; the curve shows 1/|A<sub>m</sub>|; the highlighted part of the tube is what has been included so far.</p>
      <p>Watch the curve: it stays almost flat until the <b>last</b> step, k<sub>N</sub> = r<sub>g</sub>. The junctions alone only scatter the wave; resonances appear when the glottis closes the second end of the tube — you need two ends for echoes to bounce between.</p>
      <p>This is exactly the recursion inside the Levinson–Durbin algorithm of linear prediction. Lattice (k) and direct form (a) describe the same filter; the k's are bounded by 1 and map to areas, the a's are not and do not.</p>`,
  },
  {
    title: 'LPC: from a sound back to a tube', speed: { lbl: '(not used)', min: 1, max: 2, v: 1 },
    html: `<h3>6 · LPC: from a sound back to a tube</h3>
      <p>Run the chain backwards. The synthesiser produces a vowel; we resample it to f<sub>s</sub> = N·c/2L, pre-emphasise it (+6 dB/oct, to compensate the glottal and radiation slopes), take a 40 ms Hamming window, compute the autocorrelation and run <b>Levinson–Durbin</b> to get k<sub>1</sub>…k<sub>N</sub>. Reversing the mapping k → areas gives a tube (Wakita 1973).</p>
      <p>Top: the spectrum of the frame (white) and the LPC envelope (orange) — LPC finds the formants well. Bottom: the true area function (outline) and the recovered one (filled).</p>
      <p><b>Why they differ.</b> The LPC tube is lossless with an ideal open end; the real one has losses, a glottal source that is not white, and a radiation that pre-emphasis only approximates. Many tubes share almost the same envelope, so the inverse problem is ill-posed (Sondhi 1979): the formants are recovered, the shape only roughly.</p>
      <div class="try">Try: other vowels; change N (and so f<sub>s</sub>).</div>`,
  },
];
for (const [i, sc] of SCENES.entries()) { const b = document.createElement('button'); b.textContent = i + 1; b.title = sc.title; b.addEventListener('click', () => applyScene(i)); $('#scenes').appendChild(b); }
$('#prev').addEventListener('click', () => applyScene(Math.max(0, S.scene - 1)));
$('#next').addEventListener('click', () => applyScene(Math.min(SCENES.length - 1, S.scene + 1)));

const logMap = (min, max) => ({ to: (v) => (Math.log(v / min) / Math.log(max / min)) * 1000, from: (t) => min * Math.pow(max / min, t / 1000) });
function speedMap() { const sp = SCENES[S.scene].speed; return logMap(sp.min, sp.max); }
function applyScene(i) {
  S.scene = i; S.speed = SCENES[i].speed.v;
  [...$('#scenes').children].forEach((b, j) => b.classList.toggle('on', j === i));
  $('#story').innerHTML = SCENES[i].html;
  impulse(); omega = 0; stepM = 0; acc = 0;
  if (i === 5) runLPC();
  refresh();
}
function refresh() {
  const sp = SCENES[S.scene].speed;
  $('#speedLbl').textContent = sp.lbl; $('#speed').value = speedMap().to(S.speed); $('#speedOut').textContent = S.speed < 10 ? S.speed.toFixed(1) : Math.round(S.speed);
  $('#n').value = S.N; $('#nOut').textContent = S.N;
  $('#rg').value = S.rg * 1000; $('#rgOut').textContent = S.rg.toFixed(3);
  $('#shape').value = S.shape; $('#play').textContent = S.playing ? '❚❚ pause' : '▶ play';
  $('#vowelRow').classList.toggle('hidden', S.scene !== 5);
  $('#stepBtn').classList.toggle('hidden', S.scene > 1);
}
$('#speed').addEventListener('input', (e) => { S.speed = speedMap().from(+e.target.value); refresh(); });
$('#n').addEventListener('input', (e) => { S.N = +e.target.value; S.areas = SHAPES[S.shape](S.N); rebuild(true); if (S.scene === 5) runLPC(); refresh(); });
$('#rg').addEventListener('input', (e) => { S.rg = Math.min(0.999, +e.target.value / 1000); rebuild(); refresh(); });
$('#shape').addEventListener('change', (e) => { setShape(e.target.value); if (S.scene === 5) runLPC(); });
$('#vowel').addEventListener('change', (e) => { S.vowel = e.target.value; runLPC(); });
$('#play').addEventListener('click', () => { S.playing = !S.playing; refresh(); });
$('#stepBtn').addEventListener('click', () => { S.playing = false; advance(); refresh(); });
$('#restart').addEventListener('click', () => { impulse(); omega = 0; stepM = 0; });

// tube editor
const ed = $('#tubeEd'); let dragging = false;
function edPaint(e) {
  const r = ed.getBoundingClientRect(), x = (e.clientX - r.left) / r.width, y = (e.clientY - r.top) / r.height;
  const i = clamp(Math.floor(x * S.N), 0, S.N - 1);
  S.areas[i] = Math.exp(Math.log(0.2) + (1 - clamp(y, 0, 1)) * Math.log(10 / 0.2));
  S.shape = 'custom'; rebuild(); if (S.scene === 5) runLPC();
}
ed.addEventListener('pointerdown', (e) => { ed.setPointerCapture(e.pointerId); dragging = true; edPaint(e); });
ed.addEventListener('pointermove', (e) => { if (dragging) edPaint(e); });
ed.addEventListener('pointerup', () => { dragging = false; });

// ── LPC pipeline ─────────────────────────────────────────────────────────
function runLPC() {
  const fs48 = 48000, v = new Voice(fs48), art = { ...ART_DEFAULT, ...PHONEMES[S.vowel] };
  v.setParams({ profile: areaProfile(art), f0: 110, pressure: 0.8, voicing: 1, tension: 0.5, vibrato: 0 }); v.snap();
  const x = new Float32Array(fs48 * 0.5); v.render(x);
  // low-pass (windowed sinc) then linear-interpolate to fs
  const target = fs(), fc = 0.45 * target / fs48, M = 127, hlp = [];
  for (let i = 0; i < M; i++) { const t = i - (M - 1) / 2, w = 0.54 - 0.46 * Math.cos((2 * Math.PI * i) / (M - 1)); hlp.push((t === 0 ? 2 * fc : Math.sin(2 * Math.PI * fc * t) / (Math.PI * t)) * w); }
  const y = new Float64Array(x.length);
  for (let i = M; i < x.length; i++) { let s = 0; for (let j = 0; j < M; j++) s += hlp[j] * x[i - j]; y[i] = s; }
  const ratio = fs48 / target, len = Math.floor(0.04 * target), start = 0.3 * fs48, frame = [];
  for (let i = 0; i < len; i++) { const p = start + i * ratio, i0 = Math.floor(p), f = p - i0; frame.push(y[i0] * (1 - f) + y[i0 + 1] * f); }
  const pre = frame.map((s, i) => (i ? s - 0.97 * frame[i - 1] : s)).map((s, i) => s * (0.54 - 0.46 * Math.cos((2 * Math.PI * i) / (len - 1))));
  const { a: la, k: lk, err } = levinson(autocorr(pre, S.N), S.N);
  const { areas } = areasFromK(lk);
  const truth = Array.from(resampleProfile(areaProfile(art), S.N));
  // spectrum of the frame
  const NF = 2048, spec = [];
  for (let b = 0; b < NF / 2; b++) { const w = (Math.PI * b) / (NF / 2); let re = 0, im = 0; for (let i = 0; i < pre.length; i++) { re += pre[i] * Math.cos(w * i); im -= pre[i] * Math.sin(w * i); } spec.push([w, Math.hypot(re, im)]); }
  const env = allPoleResponse(la, spec.map((s) => s[0])).map((v) => v * Math.sqrt(err));
  const geo = (arr) => Math.exp(arr.reduce((s, v) => s + Math.log(v), 0) / arr.length);
  lpc = { k: lk, recovered: areas.map((v) => v / geo(areas)), truth: truth.map((v) => v / geo(truth)), spec, env };
}

// ── simulation step ──────────────────────────────────────────────────────
function advance() { const y = lattice.step(n === 0 ? 1 : 0); h.push(y); n++; if (h.length > 2048) h.shift(); }

// ── drawing helpers ──────────────────────────────────────────────────────
function fit(cv) { const d = devicePixelRatio || 1, w = Math.round(cv.clientWidth * d), hh = Math.round(cv.clientHeight * d); if (cv.width !== w || cv.height !== hh) { cv.width = w; cv.height = hh; } return [cv.getContext('2d'), d, w, hh]; }
const warmCool = (v) => { const q = Math.min(1, Math.abs(v)); return v >= 0 ? `rgba(255,${Math.round(150 - 30 * q)},${Math.round(70 - 20 * q)},${0.2 + 0.75 * q})` : `rgba(70,${Math.round(160 + 10 * q)},255,${0.2 + 0.75 * q})`; };
const txt = (c, d, s, x, y, o = {}) => { c.fillStyle = o.color ?? '#8b98a8'; c.font = `${o.weight ?? ''} ${(o.size ?? 11) * d}px ${o.mono ? 'ui-monospace,monospace' : 'system-ui'}`; c.textAlign = o.align ?? 'start'; c.fillText(s, x, y); c.textAlign = 'start'; };
function arrow(c, x1, y1, x2, y2, d, col = '#8b98a8') { c.strokeStyle = col; c.fillStyle = col; c.lineWidth = 1.4 * d; c.beginPath(); c.moveTo(x1, y1); c.lineTo(x2, y2); c.stroke(); const a = Math.atan2(y2 - y1, x2 - x1), s = 6 * d; c.beginPath(); c.moveTo(x2, y2); c.lineTo(x2 - s * Math.cos(a - 0.4), y2 - s * Math.sin(a - 0.4)); c.lineTo(x2 - s * Math.cos(a + 0.4), y2 - s * Math.sin(a + 0.4)); c.closePath(); c.fill(); }

function drawTubeStrip(c, d, x0, y0, w, hh, areas, opt = {}) {
  const N = areas.length, cw = w / N, cy = y0 + hh / 2, mx = Math.max(...areas, 1), s = (hh / 2 - 4 * d) / Math.sqrt(mx);
  for (let i = 0; i < N; i++) {
    const r = Math.sqrt(areas[i]) * s, x = x0 + i * cw, on = opt.highlightFrom === undefined || i >= opt.highlightFrom;
    c.fillStyle = opt.fill ?? (on ? 'rgba(255,166,87,.25)' : 'rgba(139,152,168,.08)'); c.fillRect(x, cy - r, cw, 2 * r);
    c.strokeStyle = opt.stroke ?? (on ? '#c9d1d9' : '#3b4452'); c.lineWidth = 1.3 * d; c.strokeRect(x, cy - r, cw, 2 * r);
  }
}
function drawResponse(c, d, x0, y0, w, hh, vals, opt = {}) {
  const db = vals.map((v) => 20 * Math.log10(v + 1e-12)), mx = opt.max ?? Math.max(...db), lo = mx - (opt.range ?? 50);
  const X = (i) => x0 + (i / (vals.length - 1)) * w, Y = (v) => y0 + hh - clamp((v - lo) / (mx - lo), 0, 1) * hh;
  c.beginPath(); db.forEach((v, i) => (i ? c.lineTo(X(i), Y(v)) : c.moveTo(X(i), Y(v))));
  c.strokeStyle = opt.color ?? '#ffa657'; c.lineWidth = (opt.width ?? 2) * d; if (opt.dash) c.setLineDash(opt.dash.map((v) => v * d)); c.stroke(); c.setLineDash([]);
  return { X, Y, mx, lo };
}
function freqAxis(c, d, x0, y0, w) {
  const F = fs() / 2, step = F > 6000 ? 2000 : F > 3000 ? 1000 : 500;
  for (let f = 0; f <= F + 1; f += step) { const x = x0 + (f / F) * w; c.strokeStyle = '#1e252e'; c.lineWidth = d; c.beginPath(); c.moveTo(x, y0 - 4 * d); c.lineTo(x, y0); c.stroke(); txt(c, d, f >= 1000 ? `${f / 1000}k` : `${f}`, x, y0 + 12 * d, { align: 'center', size: 10 }); }
  txt(c, d, `Hz   (f_s/2 = ${Math.round(F)} Hz = ω π)`, x0 + w, y0 + 24 * d, { align: 'end', size: 10 });
}

// ── scene drawings ───────────────────────────────────────────────────────
function drawLattice(c, d, W, H) {
  const N = S.N, x0 = 96 * d, x1 = W - 96 * d, yt = H * 0.3, yb = H * 0.72, sw = (x1 - x0) / N, show = N <= 9;
  const col = (m) => x0 + (N - m) * sw;                    // node column of f_m / g_m (m = N at the left)
  const adder = (x, y) => { c.fillStyle = '#0d1117'; c.strokeStyle = '#e6edf3'; c.lineWidth = 1.3 * d; c.beginPath(); c.arc(x, y, 8 * d, 0, 7); c.fill(); c.stroke(); c.beginPath(); c.moveTo(x - 4 * d, y); c.lineTo(x + 4 * d, y); c.moveTo(x, y - 4 * d); c.lineTo(x, y + 4 * d); c.stroke(); };
  txt(c, d, 'x[n] →', x0 - 14 * d, yt + 4 * d, { color: '#58a6ff', align: 'end', size: 13, weight: '600' });
  txt(c, d, 'glottis', x0 - 14 * d, yt + 20 * d, { color: '#58a6ff', align: 'end', size: 10 });
  txt(c, d, '→ y[n]', x1 + 14 * d, yt + 4 * d, { color: '#56d364', size: 13, weight: '600' });
  txt(c, d, 'lips', x1 + 14 * d, yt + 20 * d, { color: '#56d364', size: 10 });
  txt(c, d, 'forward rail f', x0 - 14 * d, yt - 24 * d, { align: 'end', size: 10 }); txt(c, d, 'echo rail g', x0 - 14 * d, yb + 4 * d, { align: 'end', size: 10 });
  for (let m = N; m >= 1; m--) {
    const xl = col(m), xr = col(m - 1);
    const xa = xr - sw * 0.42, xdel = xr - sw * 0.22, xb = xl + sw * 0.2, xtap = xr - sw * 0.3;
    c.fillStyle = '#11161d'; c.strokeStyle = '#2a313c'; c.lineWidth = d; c.beginPath(); c.roundRect(xl + 4 * d, yt - 44 * d, sw - 8 * d, yb - yt + 80 * d, 8 * d); c.fill(); c.stroke();
    // top rail: f_m → adder (−k·g delayed) → f_{m−1}
    arrow(c, xl + 9 * d, yt, xa - 9 * d, yt, d); arrow(c, xa + 8 * d, yt, xr - 10 * d, yt, d); adder(xa, yt);
    // bottom rail: g_{m−1} → z⁻¹ → tap → adder (+k·f_{m−1}) → g_m
    arrow(c, xr - 10 * d, yb, xdel + 15 * d, yb, d);
    c.fillStyle = '#0d1117'; c.strokeStyle = '#ffa657'; c.lineWidth = 1.3 * d; c.beginPath(); c.roundRect(xdel - 15 * d, yb - 11 * d, 30 * d, 22 * d, 4 * d); c.fill(); c.stroke();
    txt(c, d, 'z⁻¹', xdel, yb + 4 * d, { align: 'center', color: '#e6edf3', size: 11 });
    arrow(c, xdel - 15 * d, yb, xb + 9 * d, yb, d); arrow(c, xb - 8 * d, yb, xl + 10 * d, yb, d); adder(xb, yb);
    // cross terms
    c.fillStyle = '#56d364'; c.beginPath(); c.arc(xa, yb, 3 * d, 0, 7); c.fill(); c.beginPath(); c.arc(xtap, yt, 3 * d, 0, 7); c.fill();
    arrow(c, xa, yb - 3 * d, xa, yt + 9 * d, d, '#56d364');                    // delayed g_{m−1} up, ×(−k)
    arrow(c, xtap, yt + 3 * d, xb + 6 * d, yb - 6 * d, d, '#56d364');          // f_{m−1} down, ×(+k)
    txt(c, d, '×(−k)', xa + 6 * d, yt + 0.22 * (yb - yt), { color: '#56d364', size: 11, weight: '600' });
    txt(c, d, '×(+k)', xtap + 0.8 * (xb - xtap) - 8 * d, yt + 0.8 * (yb - yt), { align: 'end', color: '#56d364', size: 11, weight: '600' });
    txt(c, d, `k${m} = ${k[m - 1].toFixed(2)}${m === N ? '  (= r_g)' : ''}`, (xl + xr) / 2, yt - 50 * d, { align: 'center', color: '#56d364', size: 11, mono: true });
  }
  for (let m = 0; m <= N; m++) {                                                 // node values
    const x = col(m);
    for (const [arr, y] of [[lattice.f, yt], [lattice.g, yb]]) {
      const v = arr[m] ?? 0; c.fillStyle = warmCool(v * 2); c.beginPath(); c.arc(x, y, 9 * d, 0, 7); c.fill(); c.strokeStyle = '#c9d1d9'; c.lineWidth = d; c.stroke();
      if (show) txt(c, d, v.toFixed(2), x, y + (y === yt ? -14 : 24) * d, { align: 'center', size: 10, mono: true, color: '#e6edf3' });
    }
    if (show) { txt(c, d, `f${m}`, x, yt + 26 * d, { align: 'center', size: 9.5 }); txt(c, d, `g${m}`, x, yb - 16 * d, { align: 'center', size: 9.5 }); }
  }
  txt(c, d, `n = ${n}`, 10 * d, 18 * d, { size: 13, mono: true, color: '#e6edf3' });
  txt(c, d, `f_s = N·c/2L = ${Math.round(fs())} Hz`, 10 * d, 34 * d, { size: 11 });
}
function drawStems(c, d, W, H, count, title) {
  const x0 = 40 * d, x1 = W - 14 * d, yc = H * 0.55, list = h.slice(-count);
  const mx = Math.max(0.3, ...list.map(Math.abs)), amp = (H * 0.38) / mx;
  c.strokeStyle = '#2a313c'; c.lineWidth = d; c.beginPath(); c.moveTo(x0, yc); c.lineTo(x1, yc); c.stroke();
  txt(c, d, title, x0, 14 * d);
  const step = (x1 - x0) / count;
  list.forEach((v, i) => { const x = x0 + (i + 0.5) * step; c.strokeStyle = i === list.length - 1 ? '#ffa657' : '#58a6ff'; c.lineWidth = Math.min(3, Math.max(1, step / 3)) * d / (d > 1 ? 1 : 1); c.beginPath(); c.moveTo(x, yc); c.lineTo(x, yc - v * amp); c.stroke(); if (step > 6 * d) { c.fillStyle = c.strokeStyle; c.beginPath(); c.arc(x, yc - v * amp, 2.5 * d, 0, 7); c.fill(); } });
}
function drawDFT(c, d, W, H) {
  const x0 = 46 * d, x1 = W - 14 * d, y0 = 22 * d, y1 = H - 30 * d;
  txt(c, d, `|DFT of the ${h.length} samples so far| (white)  vs  1/|A(e^jω)| (orange)`, x0, 14 * d);
  const NF = 512, mag = [];
  for (let b = 0; b < NF; b++) { const w = (Math.PI * b) / (NF - 1); let re = 0, im = 0; for (let i = 0; i < h.length; i++) { re += h[i] * Math.cos(w * i); im -= h[i] * Math.sin(w * i); } mag.push(Math.hypot(re, im)); }
  const mx = 20 * Math.log10(Math.max(...resp));
  drawResponse(c, d, x0, y0, x1 - x0, y1 - y0, resp, { max: mx, range: 50 });
  if (h.length) drawResponse(c, d, x0, y0, x1 - x0, y1 - y0, mag, { max: mx, range: 50, color: '#e6edf3', width: 1.6 });
  freqAxis(c, d, x0, y1 + 4 * d, x1 - x0);
}
function drawZPlane(c, d, W, H, showB) {
  const side = Math.min(H - 30 * d, W * 0.42), cx = 20 * d + side / 2, cy = H / 2 + 6 * d, R = side / 2 - 18 * d;
  c.strokeStyle = '#2a313c'; c.lineWidth = d; c.beginPath(); c.moveTo(cx - R - 12 * d, cy); c.lineTo(cx + R + 12 * d, cy); c.moveTo(cx, cy - R - 12 * d); c.lineTo(cx, cy + R + 12 * d); c.stroke();
  c.strokeStyle = '#8b98a8'; c.lineWidth = 1.5 * d; c.beginPath(); c.arc(cx, cy, R, 0, 7); c.stroke();
  txt(c, d, 'z-plane', cx - R, cy - R - 4 * d, { size: 11 }); txt(c, d, 'ω = 0', cx + R - 6 * d, cy + 14 * d, { size: 10, align: 'end' }); txt(c, d, 'ω = π (f_s/2)', cx - R + 6 * d, cy + 14 * d, { size: 10 });
  const P = [cx + R * Math.cos(omega), cy - R * Math.sin(omega)];
  let prod = 1;
  for (const [re, im] of roots) {
    const x = cx + re * R, y = cy - im * R, dist = Math.hypot(Math.cos(omega) - re, Math.sin(omega) - im); prod *= dist;
    c.strokeStyle = `rgba(88,166,255,${clamp(0.15 + 0.5 / (dist * 4 + 0.2), 0.15, 0.95)})`; c.lineWidth = 1.2 * d; c.beginPath(); c.moveTo(P[0], P[1]); c.lineTo(x, y); c.stroke();
  }
  for (const [re, im] of roots) {
    const x = cx + re * R, y = cy - im * R; c.strokeStyle = '#ffa657'; c.lineWidth = 2.2 * d; c.beginPath(); c.moveTo(x - 5 * d, y - 5 * d); c.lineTo(x + 5 * d, y + 5 * d); c.moveTo(x + 5 * d, y - 5 * d); c.lineTo(x - 5 * d, y + 5 * d); c.stroke();
    if (im > 1e-6) {
      const r = Math.hypot(re, im), F = hz(Math.atan2(im, re)), B = (-Math.log(r) * fs()) / Math.PI;
      txt(c, d, showB ? `${Math.round(F)} Hz · B ${Math.round(B)}` : `${Math.round(F)} Hz`, x + 8 * d, y - 6 * d, { size: 10, color: '#ffa657' });
      if (showB) txt(c, d, `r = ${r.toFixed(3)}`, x + 8 * d, y + 8 * d, { size: 10 });
    }
  }
  c.fillStyle = '#e6edf3'; c.beginPath(); c.arc(P[0], P[1], 5 * d, 0, 7); c.fill();
  txt(c, d, `N-fold zero at the origin`, cx + 6 * d, cy + 14 * d, { size: 9.5 });
  // response traced
  const rx0 = cx + R + 60 * d, rx1 = W - 14 * d, ry0 = 34 * d, ry1 = H - 34 * d;
  txt(c, d, '|H(e^jω)| = 1 / Π dᵢ', rx0, 18 * d, { size: 12, color: '#e6edf3' });
  const mx = 20 * Math.log10(Math.max(...resp));
  drawResponse(c, d, rx0, ry0, rx1 - rx0, ry1 - ry0, resp, { max: mx, range: 50, color: 'rgba(255,166,87,.25)', width: 1.5 });
  const upto = Math.round(clamp(omega / Math.PI, 0, 1) * (OM.length - 1));
  const g = drawResponse(c, d, rx0, ry0, rx1 - rx0, ry1 - ry0, resp.slice(0, upto + 1).concat(new Array(OM.length - upto - 1).fill(NaN)), { max: mx, range: 50 });
  const yv = 20 * Math.log10(1 / prod), xx = rx0 + (omega / Math.PI) * (rx1 - rx0);
  c.fillStyle = '#e6edf3'; c.beginPath(); c.arc(xx, g.Y(yv), 4.5 * d, 0, 7); c.fill();
  freqAxis(c, d, rx0, ry1 + 4 * d, rx1 - rx0);
  txt(c, d, `ω = ${omega.toFixed(2)}  ·  f = ${Math.round(hz(omega))} Hz  ·  Π dᵢ = ${prod.toExponential(2)}`, rx1, 18 * d, { size: 10.5, mono: true, align: 'end' });
}
function drawStepUp(c, d, W, H) {
  const m = Math.min(stepM, S.N), am = polys[m], x0 = 46 * d, x1 = W - 14 * d;
  txt(c, d, `step m = ${m} of ${S.N}   ·   A_${m}(z) = ${am.map((v, i) => (i === 0 ? '1' : `${v >= 0 ? '+' : '−'} ${Math.abs(v).toFixed(2)} z⁻${i}`)).join(' ')}`, x0, 16 * d, { size: 11, mono: true, color: '#e6edf3' });
  const yb = H * 0.42, bh = H * 0.15, bw = Math.min(40 * d, (x1 - x0) / (S.N + 1) * 0.6), mxa = Math.max(1, ...polys[S.N].map(Math.abs));
  c.strokeStyle = '#2a313c'; c.lineWidth = d; c.beginPath(); c.moveTo(x0, yb); c.lineTo(x1, yb); c.stroke();
  txt(c, d, 'direct-form coefficients a_i', x0, yb - bh - 10 * d, { size: 10 });
  for (let i = 0; i <= S.N; i++) {
    const x = x0 + ((i + 0.5) / (S.N + 1)) * (x1 - x0), v = am[i] ?? 0;
    c.fillStyle = i <= m ? (i === m && m > 0 ? '#56d364' : '#58a6ff') : '#2a313c'; c.fillRect(x - bw / 2, v >= 0 ? yb - (v / mxa) * bh : yb, bw, Math.abs(v / mxa) * bh || 1);
    txt(c, d, `a${i}`, x, yb + bh + 14 * d, { align: 'center', size: 10 });
  }
  const ry0 = H * 0.66, ry1 = H - 28 * d;
  const mx = 20 * Math.log10(Math.max(...resp)) + 3;
  if (m > 0) drawResponse(c, d, x0, ry0, x1 - x0, ry1 - ry0, allPoleResponse(polys[m - 1], OM), { max: mx, range: 45, color: 'rgba(139,152,168,.45)', width: 1.3 });
  drawResponse(c, d, x0, ry0, x1 - x0, ry1 - ry0, allPoleResponse(am, OM), { max: mx, range: 45 });
  txt(c, d, '1/|A_m(e^jω)|  (grey: previous step)', x0, ry0 - 4 * d, { size: 10 });
  freqAxis(c, d, x0, ry1 + 4 * d, x1 - x0);
}
function drawSubTube(c, d, W, H, opt = {}) {
  const x0 = 60 * d, x1 = W - 60 * d;
  drawTubeStrip(c, d, x0, 18 * d, x1 - x0, H - 56 * d, S.areas, opt);
  txt(c, d, 'glottis', x0, H - 22 * d, { size: 10 }); txt(c, d, 'lips', x1, H - 22 * d, { size: 10, align: 'end' });
  const cw = (x1 - x0) / S.N;
  for (let m = 1; m <= S.N - 1; m++) { const j = S.N - m; txt(c, d, `k${m} ${k[m - 1].toFixed(2)}`, x0 + j * cw, H - 8 * d, { size: 9.5, align: 'center', mono: true, color: '#56d364' }); }
  txt(c, d, `k${S.N} = r_g ${S.rg.toFixed(2)}`, x0 - 6 * d, 12 * d, { size: 9.5, mono: true, color: '#56d364' });
  txt(c, d, `N = ${S.N} sections · L = 17.5 cm · f_s = ${Math.round(fs())} Hz`, x1, 12 * d, { size: 10, align: 'end' });
}
function drawLPC(c, d, W, H, sub) {
  if (!lpc) return;
  const x0 = 46 * d, x1 = W - 14 * d;
  if (!sub) {
    const y0 = 26 * d, y1 = H - 30 * d;
    txt(c, d, `frame spectrum (white) and LPC envelope of order ${S.N} (orange) — vowel /${S.vowel}/, f_s = ${Math.round(fs())} Hz`, x0, 14 * d);
    const db = lpc.spec.map((s) => 20 * Math.log10(s[1] + 1e-12)), mx = Math.max(...db) + 3;
    drawResponse(c, d, x0, y0, x1 - x0, y1 - y0, lpc.spec.map((s) => s[1]), { max: mx, range: 60, color: '#e6edf3', width: 1.2 });
    drawResponse(c, d, x0, y0, x1 - x0, y1 - y0, lpc.env, { max: mx, range: 60, width: 2.4 });
    freqAxis(c, d, x0, y1 + 4 * d, x1 - x0);
  } else {
    const N = S.N, cw = (x1 - x0) / N, cy = H / 2, mx = Math.max(...lpc.truth, ...lpc.recovered), s = (H / 2 - 22 * d) / Math.sqrt(mx);
    for (let i = 0; i < N; i++) {
      const x = x0 + i * cw, rr = Math.sqrt(lpc.recovered[i]) * s, rt = Math.sqrt(lpc.truth[i]) * s;
      c.fillStyle = 'rgba(255,166,87,.45)'; c.fillRect(x + 2 * d, cy - rr, cw - 4 * d, 2 * rr);
      c.strokeStyle = '#e6edf3'; c.lineWidth = 1.6 * d; c.strokeRect(x + 1 * d, cy - rt, cw - 2 * d, 2 * rt);
    }
    txt(c, d, 'true area function (outline) vs recovered by LPC (filled) — both normalised to the same mean', x0, 14 * d);
    txt(c, d, 'glottis', x0, H - 6 * d, { size: 10 }); txt(c, d, 'lips', x1, H - 6 * d, { size: 10, align: 'end' });
  }
}
function drawEditor() {
  const [c, d, W, H] = fit(ed); c.clearRect(0, 0, W, H);
  const cw = W / S.N, Y = (a) => H - (Math.log(a / 0.2) / Math.log(10 / 0.2)) * (H - 6 * d);
  for (let i = 0; i < S.N; i++) { const y = Y(clamp(S.areas[i], 0.2, 10)); c.fillStyle = 'rgba(255,166,87,.35)'; c.fillRect(i * cw + 2 * d, y, cw - 4 * d, H - y); c.strokeStyle = '#ffa657'; c.lineWidth = 1.5 * d; c.beginPath(); c.moveTo(i * cw + 2 * d, y); c.lineTo((i + 1) * cw - 2 * d, y); c.stroke(); }
}

// ── loop ─────────────────────────────────────────────────────────────────
let last = performance.now();
function frame(now) {
  const dt = Math.min(0.1, (now - last) / 1000); last = now;
  if (S.playing) {
    if (S.scene <= 1) { acc += S.speed * dt; while (acc >= 1) { advance(); acc -= 1; } if (S.scene === 0 && n > 60) impulse(); if (S.scene === 1 && n > 600) impulse(); }
    else if (S.scene <= 3) { omega += (S.speed / 60) * Math.PI * dt; if (omega > Math.PI) omega = 0; }
    else if (S.scene === 4) { acc += dt / S.speed; if (acc >= 1) { acc = 0; stepM = stepM >= S.N ? 0 : stepM + 1; } }
  }
  const [c, d, W, H] = fit($('#main')); c.clearRect(0, 0, W, H);
  const [c2, d2, W2, H2] = fit($('#sub')); c2.clearRect(0, 0, W2, H2);
  if (S.scene === 0) { drawLattice(c, d, W, H); drawStems(c2, d2, W2, H2, 60, 'output y[n] = impulse response h[n]  (newest in orange)'); }
  else if (S.scene === 1) { drawStems(c, d, W, H, 300, `impulse response h[n], n = 0…${n}`); drawDFT(c2, d2, W2, H2); }
  else if (S.scene === 2 || S.scene === 3) { drawZPlane(c, d, W, H, S.scene === 3); drawSubTube(c2, d2, W2, H2); }
  else if (S.scene === 4) { drawStepUp(c, d, W, H); drawSubTube(c2, d2, W2, H2, { highlightFrom: stepM >= S.N ? 0 : S.N - 1 - stepM }); }
  else { drawLPC(c, d, W, H, false); drawLPC(c2, d2, W2, H2, true); }
  drawEditor();
  requestAnimationFrame(frame);
}
S.areas = SHAPES[S.shape](S.N); rebuild(true);
applyScene(0);
requestAnimationFrame(frame);
